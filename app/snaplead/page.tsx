import { redirect } from "next/navigation";

/** Snap Lead tient sur une seule page : l'ancienne adresse ouvre l'onglet « À qui écrire ». */
export default function SnapLeadPage() {
  redirect("/?t=ecrire");
}
