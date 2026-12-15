(() => {
  const STARTUP_KEY = "roof-tiles-startup-v1";
  const PROFILE_KEY = "roof-tiles-profile-v1";
  const RESTORE_JOURNAL = "roof-tiles-restore-journal-v1";
  const $ = id => document.getElementById(id);

  function show(screen) {
    for (const name of ["onboarding", "home", "games", "board", "friends", "profile"]) {
      const el = $(`screen-${name}`);
      if (el) el.hidden = name !== screen;
    }
    const opening = $("app-opening");
    if (opening) opening.hidden = true;
    const main = $("main");
    if (main) main.setAttribute("aria-busy", "false");
    document.body.classList.remove("app-opening");
  }

  try {
    if (localStorage.getItem(RESTORE_JOURNAL)) return;
    const rawProfile = localStorage.getItem(PROFILE_KEY);
    if (!rawProfile) {
      if (location.hash.startsWith("#pair=")) return;
      show("onboarding");
      return;
    }
    const profile = JSON.parse(rawProfile);
    const owner = profile?.event?.pubkey;
    if (profile?.status !== "ready" || typeof owner !== "string") return;
    const rawStartup = localStorage.getItem(STARTUP_KEY);
    if (!rawStartup) return;
    const snapshot = JSON.parse(rawStartup);
    if (snapshot?.version !== 1 || snapshot.owner !== owner
      || typeof snapshot.name !== "string" || !snapshot.home
      || typeof snapshot.home.turn !== "string"
      || typeof snapshot.home.scores !== "string"
      || typeof snapshot.home.play !== "string") return;

    $("home-heading").textContent = `Welcome, ${snapshot.name}!`;
    $("home-turn").textContent = snapshot.home.turn;
    $("home-turn").title = snapshot.home.turn;
    $("home-scores").textContent = snapshot.home.scores;
    $("home-play").textContent = snapshot.home.play;
    $("home-play").disabled = false;
    if ($("game-menu")) $("game-menu").hidden = false;
    if ($("menu-player")) $("menu-player").hidden = false;
    if ($("menu-player-name")) $("menu-player-name").textContent = snapshot.name;
    if ($("menu-player-code") && typeof snapshot.code === "string") $("menu-player-code").textContent = snapshot.code;
    const first = [...snapshot.name.trim()][0]?.toUpperCase() || "?";
    if ($("menu-avatar")) $("menu-avatar").textContent = first;
    show("home");
    window.__roofTilesBoot = { screen: "home", snapshot };
  } catch {}
})();
