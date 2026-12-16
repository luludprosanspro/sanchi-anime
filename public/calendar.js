const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

async function loadData() {
  const json = await api("/api/episodes");
  return { monday: new Date(json.monday), end: new Date(json.end), weeks: json.weeks, episodes: json.episodes };
}

function createCard(ep) {
  const card = el("article", "card");

  const cover = makeLink(ep.animeId, animeUrl(ep.animeId), undefined, "cover-link");
  const img = el("img");
  if (ep.cover) img.src = ep.cover;
  img.alt = ep.title;
  img.loading = "lazy";
  cover.append(img);

  const info = el("div", "info");
  const h3 = el("h3");
  h3.append(makeLink(ep.animeId, animeUrl(ep.animeId), ep.title));

  const time = new Date(ep.airingAt * 1000).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const countdown = el("p", "countdown");
  countdown.dataset.time = ep.airingAt;

  const platforms = el("div", "platforms");
  if (ep.platforms.length) ep.platforms.forEach(p => platforms.append(makeLink(ep.animeId, p.url, p.name)));
  else platforms.append(el("span", "no-platform", "Plateforme non renseignée"));

  info.append(h3, el("p", null, `Épisode ${ep.episode} · ${time}`), countdown, platforms);
  card.append(cover, info);
  return card;
}

function renderCalendar(data) {
  const calendar = document.getElementById("calendar");
  const left = calendar.scrollLeft, top = calendar.scrollTop;     // garde ta position de défilement
  calendar.replaceChildren();

  const totalDays = data.weeks * 7;
  const byDay = Array.from({ length: totalDays }, () => []);
  data.episodes.forEach(ep => {
    const i = Math.round((startOfDay(new Date(ep.airingAt * 1000)) - data.monday) / 86400000);
    if (i >= 0 && i < totalDays) byDay[i].push(ep);
  });

  const today = startOfDay(new Date());
  for (let i = 0; i < totalDays; i++) {
    const date = addDays(data.monday, i);
    const col = el("section", "day");
    if (date.getTime() === today.getTime()) col.classList.add("today");
    if (i > 0 && i % 7 === 0) col.classList.add("week-start");   // début de la 2e semaine

    const h = el("h2", null, DAYS[i % 7] + " ");
    h.append(el("small", null, date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })));
    col.append(h);

    byDay[i].forEach(ep => col.append(createCard(ep)));
    calendar.append(col);
  }
  calendar.scrollLeft = left;
  calendar.scrollTop = top;
}

function updateCountdowns() {
  const now = Math.floor(Date.now() / 1000);
  document.querySelectorAll(".countdown").forEach(p => {
    const diff = p.dataset.time - now;
    if (diff <= 0) { p.textContent = "✅ Déjà sorti"; p.classList.add("released"); return; }
    const d = Math.floor(diff / 86400), h = Math.floor((diff % 86400) / 3600);
    const m = Math.floor((diff % 3600) / 60), s = diff % 60;
    p.textContent = `⏳ ${d}j ${h}h ${m}m ${s}s`;
  });
}

async function refresh() {
  try {
    const data = await loadData();
    document.getElementById("week-label").textContent =
      `Semaine du ${data.monday.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}`;
    renderCalendar(data);
    updateCountdowns();
  } catch (err) {
    console.error(err);
    document.getElementById("calendar").textContent = "Impossible de charger les épisodes pour le moment.";
  }
}

setInterval(updateCountdowns, 1000);
setInterval(refresh, 5 * 60 * 1000);    // nouvelle semaine + horaires à jour
refresh();