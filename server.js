process.env.TZ = "Europe/Paris";   // les semaines se calculent à l'heure française

const express = require("express");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const Database = require("better-sqlite3");

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error("JWT_SECRET manquant ou trop court (voir .env)");
  process.exit(1);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const COOKIE_OPTIONS = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" };

const app = express();
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(cookieParser());
app.use("/api", (req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
const json = express.json({ limit: "2kb" });

// ============ BASE DE DONNÉES ============
const db = new Database("data.db");
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS anime_stats (
    anime_id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    cover TEXT,
    clicks INTEGER NOT NULL DEFAULT 0,
    last_clicked INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS click_log (
    anime_id INTEGER NOT NULL,
    visitor TEXT NOT NULL,
    ts INTEGER NOT NULL,
    PRIMARY KEY (anime_id, visitor)
  );
`);
setInterval(() => db.prepare("DELETE FROM click_log WHERE ts < ?").run(Date.now() - DAY_MS), 60 * 60 * 1000).unref();

// ============ COMPTES ============
function setSession(res, userId) {
  const token = jwt.sign({ sub: userId }, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: "7d" });
  res.cookie("token", token, { ...COOKIE_OPTIONS, maxAge: 7 * DAY_MS });
}

// Lit le cookie et retrouve l'utilisateur
function auth(req, res, next) {
  req.user = null;
  const token = req.cookies.token;
  if (token) {
    try {
      const { sub } = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
      req.user = db.prepare("SELECT id, username FROM users WHERE id = ?").get(sub) || null;
    } catch { /* jeton invalide ou expiré : visiteur non connecté */ }
  }
  next();
}
app.use(auth);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20,
  standardHeaders: true, legacyHeaders: false,
  message: { error: "Trop de tentatives, réessaie dans quelques minutes" }
});
const DUMMY_HASH = bcrypt.hashSync("mot-de-passe-factice", 12);

app.post("/api/auth/register", authLimiter, json, async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || !/^[A-Za-z0-9_]{3,20}$/.test(username))
    return res.status(400).json({ error: "Pseudo : 3 à 20 caractères (lettres, chiffres, _)" });
  if (typeof password !== "string" || password.length < 8 || password.length > 72)
    return res.status(400).json({ error: "Mot de passe : entre 8 et 72 caractères" });
  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare("INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)")
      .run(username, hash, Date.now());
    setSession(res, info.lastInsertRowid);
    res.json({ ok: true });
  } catch (err) {
    if (String(err.code).startsWith("SQLITE_CONSTRAINT")) return res.status(409).json({ error: "Ce pseudo est déjà pris" });
    console.error(err);
    res.status(500).json({ error: "Erreur serveur" });
  }
});

app.post("/api/auth/login", authLimiter, json, async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string")
    return res.status(400).json({ error: "Pseudo et mot de passe requis" });
  const user = db.prepare("SELECT id, password_hash FROM users WHERE username = ?").get(username);
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);  // même durée si le pseudo n'existe pas
  if (!user || !ok) return res.status(401).json({ error: "Pseudo ou mot de passe incorrect" });
  setSession(res, user.id);
  res.json({ ok: true });
});

app.post("/api/auth/logout", (req, res) => {
  res.clearCookie("token", COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.get("/api/auth/me", (req, res) => {
  res.json({ user: req.user ? { username: req.user.username } : null });
});

// ============ DATES ============
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const getMonday = (now = new Date()) => {
  const t = startOfDay(now);
  return addDays(t, -((t.getDay() + 6) % 7));
};

// ============ ANILIST + CACHE ============
const API_URL = "https://graphql.anilist.co";
const FR_PLATFORMS = ["Crunchyroll", "ADN", "Netflix", "Amazon Prime Video", "Disney Plus"];
const BLOCKED_GENRES = ["Ecchi", "Hentai"];
const BLOCKED_TAGS = ["Nudity", "Fanservice", "Sexual Content"]; // optionnel, à ajuster
const TAG_MIN_RANK = 50; // ignore les tags peu représentatifs de l'anime
const QUERY = `
query ($start: Int, $end: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
      airingAt
      episode
      media {
        isAdult
        genres
        tags { name rank }
        externalLinks { site url type }
        id
        title { romaji english }
        coverImage { large }
        isAdult
        externalLinks { site url type }
      }
    }
  }
}`;

async function fetchRange(startSec, endSec) {
  let page = 1, hasNext = true, all = [];
  while (hasNext && page <= 20) {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { start: startSec - 1, end: endSec, page } })
    });
    if (!res.ok) throw new Error("AniList " + res.status);
    const data = (await res.json()).data.Page;
    all = all.concat(data.airingSchedules);
    hasNext = data.pageInfo.hasNextPage;
    page++;
  }
    return all.filter(ep => {
    const m = ep.media;
    if (m.isAdult) return false;
    if ((m.genres || []).some(g => BLOCKED_GENRES.includes(g))) return false;
    if ((m.tags || []).some(t => BLOCKED_TAGS.includes(t.name) && t.rank >= TAG_MIN_RANK)) return false;
    return true;
  });
}

// On n'envoie au navigateur que le strict nécessaire, déjà nettoyé
function normalize(ep) {
  const m = ep.media;
  const cover = m.coverImage && m.coverImage.large;
  return {
    airingAt: ep.airingAt,
    episode: ep.episode,
    animeId: m.id,
    title: m.title.english || m.title.romaji,
    cover: cover && cover.startsWith("https://") ? cover : null,
    platforms: (m.externalLinks || [])
      .filter(l => l.type === "STREAMING" && FR_PLATFORMS.includes(l.site) && l.url.startsWith("https://"))
      .map(l => ({ name: l.site, url: l.url }))
  };
}

let cache = { key: null, fetchedAt: 0, episodes: [] };
const animeIndex = new Map();      // animeId → { title, cover } (sert à valider les clics)
const CACHE_MS = 5 * 60 * 1000;
let inflight = null;

async function refreshCache(monday, key) {
  try {
    const raw = await fetchRange(Math.floor(monday / 1000), Math.floor(addDays(monday, 7) / 1000));
    const episodes = raw.map(normalize);
    episodes.forEach(ep => animeIndex.set(ep.animeId, { title: ep.title, cover: ep.cover }));
    cache = { key, fetchedAt: Date.now(), episodes };
  } catch (err) {
    console.error("AniList :", err.message);
  }
}

// Une seule récupération (1 semaine) toutes les 5 minutes, partagée entre tous les visiteurs
async function getAllEpisodes() {
  const monday = getMonday();
  const key = monday.getTime();
  if (cache.key === key && Date.now() - cache.fetchedAt < CACHE_MS) return cache.episodes;
  if (!inflight) inflight = refreshCache(monday, key).finally(() => { inflight = null; });
  await inflight;
  if (cache.key !== key) throw new Error("Aucune donnée pour cette semaine");
  return cache.episodes;
}

app.get("/api/episodes", async (req, res) => {
  try {
    const all = await getAllEpisodes();
    const monday = getMonday(), end = addDays(monday, 7);      // la semaine en cours, pour tout le monde
    const from = monday.getTime() / 1000, to = end.getTime() / 1000;
    const episodes = all.filter(ep => ep.airingAt >= from && ep.airingAt < to);
    res.json({ monday: monday.getTime(), end: end.getTime(), weeks: 1, episodes });
  } catch (err) {
    res.status(502).json({ error: "Données indisponibles pour le moment" });
  }
});

// ============ CLICS ET PODIUM ============
const clickLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });

const countClick = db.transaction((id, anime, visitor, now) => {
  const row = db.prepare("SELECT ts FROM click_log WHERE anime_id = ? AND visitor = ?").get(id, visitor);
  if (row && now - row.ts < DAY_MS) return false;        // déjà compté pour ce visiteur aujourd'hui
  db.prepare(`INSERT INTO click_log (anime_id, visitor, ts) VALUES (?, ?, ?)
              ON CONFLICT(anime_id, visitor) DO UPDATE SET ts = excluded.ts`).run(id, visitor, now);
  db.prepare(`INSERT INTO anime_stats (anime_id, title, cover, clicks, last_clicked) VALUES (?, ?, ?, 1, ?)
              ON CONFLICT(anime_id) DO UPDATE SET clicks = clicks + 1, last_clicked = excluded.last_clicked`)
    .run(id, anime.title, anime.cover || null, now);
  return true;
});

app.post("/api/click", clickLimiter, json, (req, res) => {
  const id = Number((req.body || {}).animeId);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "animeId invalide" });
  // On ne fait confiance qu'à nos propres données : l'anime doit être connu du serveur
  const anime = animeIndex.get(id) || db.prepare("SELECT title, cover FROM anime_stats WHERE anime_id = ?").get(id);
  if (!anime) return res.status(404).json({ error: "Anime inconnu" });
  // Visiteur connecté = son id ; sinon une empreinte de l'IP (hachée, effacée après 24 h)
  const visitor = req.user
    ? "u" + req.user.id
    : "ip" + crypto.createHash("sha256").update(process.env.JWT_SECRET + req.ip).digest("hex").slice(0, 32);
  res.json({ counted: countClick(id, anime, visitor, Date.now()) });
});

app.get("/api/stats", (req, res) => {
  const podium = db.prepare(
    "SELECT anime_id AS id, title, cover, clicks FROM anime_stats ORDER BY clicks DESC, last_clicked DESC LIMIT 3"
  ).all();
  const ids = podium.map(p => p.id);
  const placeholders = ids.length ? ids.map(() => "?").join(",") : "-1";
  const others = db.prepare(
    `SELECT anime_id AS id, title, cover, clicks FROM anime_stats
     WHERE anime_id NOT IN (${placeholders}) ORDER BY last_clicked DESC LIMIT 30`
  ).all(...ids);
  res.json({ podium, others });
});

app.use(express.static(path.join(__dirname, "public")));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Erreur serveur" });
});

app.listen(process.env.PORT || 3000, () => console.log("Site prêt sur http://localhost:" + (process.env.PORT || 3000)));