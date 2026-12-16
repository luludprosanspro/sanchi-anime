const PAGES = [
  { path: "/", label: "Page d'accueil" },
  { path: "/calendrier.html", label: "Calendrier" }
];

// ---------- outils ----------
function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...options
  });
  let data = null;
  try { data = await res.json(); } catch { /* réponse non JSON */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || "Erreur " + res.status);
    err.status = res.status;
    throw err;
  }
  return data;
}

function animeUrl(id) { return `https://anilist.co/anime/${Number(id)}`; }

function trackClick(animeId) {
  fetch("/api/click", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ animeId }),
    keepalive: true            // l'envoi continue même si la page change
  }).catch(() => {});
}

// Crée un lien qui enregistre le clic sur l'anime
function makeLink(animeId, href, text, className) {
  const a = el("a", className, text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.addEventListener("click", () => trackClick(animeId));
  a.addEventListener("auxclick", () => trackClick(animeId));   // clic molette
  return a;
}

// ---------- fenêtre de connexion ----------
function openAuthDialog() {
  let dialog = document.getElementById("auth-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "auth-dialog";
    dialog.innerHTML = `
      <form>
        <h2>Mon compte</h2>
        <label>Nom d'utilisateur
          <input name="username" required minlength="3" maxlength="20" pattern="[A-Za-z0-9_]+" autocomplete="username">
        </label>
        <label>Mot de passe (8 caractères minimum)
          <input name="password" type="password" required minlength="8" maxlength="72" autocomplete="current-password">
        </label>
        <p id="auth-error" role="alert"></p>
        <div class="row">
          <button type="submit" value="login" class="btn">Se connecter</button>
          <button type="submit" value="register" class="btn secondary">Créer un compte</button>
          <button type="button" id="auth-cancel" class="btn ghost">Annuler</button>
        </div>
      </form>`;
    document.body.append(dialog);

    const form = dialog.querySelector("form");
    const error = dialog.querySelector("#auth-error");
    dialog.querySelector("#auth-cancel").addEventListener("click", () => dialog.close());
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const mode = e.submitter && e.submitter.value === "register" ? "register" : "login";
      const data = new FormData(form);
      error.textContent = "";
      try {
        await api(`/api/auth/${mode}`, {
          method: "POST",
          body: JSON.stringify({ username: data.get("username"), password: data.get("password") })
        });
        location.reload();
      } catch (err) {
        error.textContent = err.message;
      }
    });
  }
  dialog.showModal();
}

// ---------- menu ----------
function buildHeader(user) {
  const header = document.getElementById("site-header");
  header.replaceChildren();

  const logo = el("a", "logo", "📅 Anime Calendar");
  logo.href = "/";

  const current = location.pathname === "/index.html" ? "/" : location.pathname;
  const nav = el("nav");
  PAGES.forEach(p => {
    const a = el("a", p.path === current ? "active" : null, p.label);
    a.href = p.path;
    nav.append(a);
  });

  const account = el("div", "account");
  if (user) {
    account.append(el("span", null, `👤 ${user.username}`));
    const out = el("button", "btn small ghost", "Se déconnecter");
    out.addEventListener("click", async () => {
      await api("/api/auth/logout", { method: "POST" });
      location.reload();
    });
    account.append(out);
  } else {
    const login = el("button", "btn small", "Se connecter");
    login.addEventListener("click", openAuthDialog);
    account.append(login);
  }

  header.append(logo, nav, account);
}

// ---------- démarrage ----------
window.site = { user: null, openLogin: openAuthDialog };
site.ready = api("/api/auth/me")
  .then(r => r.user)
  .catch(() => null)
  .then(user => { site.user = user; buildHeader(user); return user; });