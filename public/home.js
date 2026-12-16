const MEDALS = ["🥇", "🥈", "🥉"];

function clicksLabel(n) { return `${n} clic${n > 1 ? "s" : ""}`; }

function coverLink(item) {
  const link = makeLink(item.id, animeUrl(item.id), undefined, "cover-link");
  const img = el("img");
  if (item.cover && item.cover.startsWith("https://")) img.src = item.cover;
  img.alt = item.title;
  img.loading = "lazy";
  link.append(img);
  return link;
}

function podiumStep(item, i) {
  const step = el("article", `step rank${i + 1}`);
  step.append(
    el("div", "medal", MEDALS[i]),
    coverLink(item),
    makeLink(item.id, animeUrl(item.id), item.title, "title-link"),
    el("p", "clicks", clicksLabel(item.clicks)),
    el("div", "block", String(i + 1))
  );
  return step;
}

function renderPodium(podium) {
  const box = document.getElementById("podium");
  box.replaceChildren();
  if (!podium.length) {
    box.append(el("p", "empty", "Pas encore de clics ! Va sur le calendrier et clique sur un anime."));
    return;
  }
  [1, 0, 2].forEach(i => { if (podium[i]) box.append(podiumStep(podium[i], i)); });   // 2e, 1er, 3e
}

function renderOthers(others) {
  const box = document.getElementById("others");
  box.replaceChildren();
  if (!others.length) {
    box.append(el("p", "empty", "Rien d'autre pour le moment."));
    return;
  }
  others.forEach(item => {
    const tile = el("article", "tile");
    tile.append(
      coverLink(item),
      makeLink(item.id, animeUrl(item.id), item.title, "title-link"),
      el("p", "clicks", clicksLabel(item.clicks))
    );
    box.append(tile);
  });
}

(async function () {
  try {
    const { podium, others } = await api("/api/stats");
    renderPodium(podium);
    renderOthers(others);
  } catch (err) {
    document.getElementById("podium").textContent = "Impossible de charger le classement.";
  }
})();