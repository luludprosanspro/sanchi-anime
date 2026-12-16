const API_URL = "https://graphql.anilist.co";
const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const FR_PLATFORMS = ["Crunchyroll", "ADN", "Netflix", "Amazon Prime Video", "Disney Plus"];

const QUERY = `
query ($start: Int, $end: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
      airingAt
      episode
      media {
        title { romaji english }
        coverImage { large }
        isAdult
        externalLinks { site url type }
      }
    }
  }
}`;
function getCurrentWeek() {
  const now = new Date();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  const nextMonday = new Date(monday);
  nextMonday.setDate(monday.getDate() + 7);
  return {
    monday,
    start: Math.floor(monday.getTime() / 1000),
    end: Math.floor(nextMonday.getTime() / 1000)
  };
}
async function fetchWeekEpisodes() {
  const { start, end } = getCurrentWeek();
  let page = 1, hasNext = true, all = [];

  while (hasNext) {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { start, end, page } })
    });
    const json = await res.json();
    const data = json.data.Page;
    all = all.concat(data.airingSchedules);
    hasNext = data.pageInfo.hasNextPage;
    page++;
  }
  return all.filter(ep => !ep.media.isAdult);
}
function escapeHTML(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function getPlatforms(media) {
  return (media.externalLinks || [])
    .filter(l => l.type === "STREAMING" && FR_PLATFORMS.includes(l.site) && l.url.startsWith("https://"))
    .map(l => ({ name: l.site, url: l.url }));
}

function groupByDay(episodes) {
  const days = Array.from({ length: 7 }, () => []);
  episodes.forEach(ep => {
    const index = (new Date(ep.airingAt * 1000).getDay() + 6) % 7;
    days[index].push(ep);
  });
  return days;
}

function createCard(ep) {
  const title = escapeHTML(ep.media.title.english || ep.media.title.romaji);
  const time = new Date(ep.airingAt * 1000).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const platforms = getPlatforms(ep.media);
  const platformHTML = platforms.length
    ? platforms.map(p => `<a href="${p.url}" target="_blank" rel="noopener">${escapeHTML(p.name)}</a>`).join("")
    : `<span class="no-platform">Plateforme non renseignée</span>`;

  const card = document.createElement("article");
  card.className = "card";
  card.innerHTML = `
    <img src="${ep.media.coverImage.large}" alt="${title}" loading="lazy">
    <div class="info">
      <h3>${title}</h3>
      <p>Épisode ${ep.episode} · ${time}</p>
      <p class="countdown" data-time="${ep.airingAt}"></p>
      <div class="platforms">${platformHTML}</div>
    </div>`;
  return card;
}

function renderCalendar(days, monday) {
  const calendar = document.getElementById("calendar");
  calendar.innerHTML = "";
  days.forEach((eps, i) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + i);
    const col = document.createElement("section");
    col.className = "day";
    col.innerHTML = `<h2>${DAYS[i]} <small>${date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</small></h2>`;
    eps.forEach(ep => col.appendChild(createCard(ep)));
    calendar.appendChild(col);
  });
}
function updateCountdowns() {
  const now = Math.floor(Date.now() / 1000);
  document.querySelectorAll(".countdown").forEach(el => {
    const diff = el.dataset.time - now;
    if (diff <= 0) {
      el.textContent = "✅ Déjà sorti";
      el.classList.add("released");
      return;
    }
    const d = Math.floor(diff / 86400);
    const h = Math.floor((diff % 86400) / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    el.textContent = `⏳ ${d}j ${h}h ${m}m ${s}s`;
  });
}

async function init() {
  const { monday, start } = getCurrentWeek();
  document.getElementById("week-label").textContent =
    `Semaine du ${monday.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}`;
  try {
    const episodes = await fetchWeekEpisodes();
    renderCalendar(groupByDay(episodes), monday);
    updateCountdowns();
    setInterval(updateCountdowns, 1000);
    // Recharge la page quand une nouvelle semaine commence
    setInterval(() => { if (getCurrentWeek().start !== start) location.reload(); }, 60000);
  } catch (err) {
    console.error(err);
    document.getElementById("calendar").textContent = "Impossible de charger les épisodes pour le moment.";
  }
}

init();