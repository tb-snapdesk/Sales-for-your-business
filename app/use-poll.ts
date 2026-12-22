"use client";

import { useEffect } from "react";

/**
 * Rafraîchit les données toutes les 5 minutes, seulement quand l'onglet est affiché, et dès qu'on y revient.
 * (Un rafraîchissement toutes les 30 s, même onglet caché, épuisait le quota de transfert de la base Neon.)
 */
export function usePoll(load: () => unknown, everyMs = 5 * 60_000) {
  useEffect(() => {
    let last = Date.now();
    const run = () => { last = Date.now(); load(); };
    load();
    const t = setInterval(() => { if (!document.hidden) run(); }, everyMs);
    const onShow = () => { if (!document.hidden && Date.now() - last > 60_000) run(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [load, everyMs]);
}
