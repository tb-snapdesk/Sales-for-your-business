import { redirect } from "next/navigation";

/** Snap Lead tient sur une seule page : l'ancienne adresse renvoie vers la partie « À qui écrire ». */
export default function SnapLeadPage() {
  redirect("/#adresses");
}
