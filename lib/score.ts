/**
 * Score d'intérêt 0-100 d'une entreprise visiteuse.
 * Volontairement simple et lisible : à ajuster avec l'équipe commerciale.
 */
export function keyPagesRegex(): RegExp {
  const list = (process.env.KEY_PAGES || "contact,devis,tarif,bureau,espace,visite")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return new RegExp(list.join("|"), "i");
}

export function computeScore(input: {
  pageviews: number;
  sessions: number;
  keyPageviews: number;
  lastSeen: string | Date;
}): number {
  const days = (Date.now() - new Date(input.lastSeen).getTime()) / 86_400_000;
  let score = 0;
  score += Math.min(input.pageviews, 20); // volume : 1 pt par page, max 20
  score += Math.min(input.keyPageviews * 10, 30); // pages "intention forte" : 10 pts, max 30
  score += Math.min(Math.max(input.sessions - 1, 0) * 10, 30); // revient plusieurs fois : 10 pts par visite en plus, max 30
  score += days <= 2 ? 20 : days <= 7 ? 10 : days <= 30 ? 5 : 0; // récence
  return Math.min(Math.round(score), 100);
}
