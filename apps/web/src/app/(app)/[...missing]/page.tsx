import { notFound } from "next/navigation";

/** An address that belongs to nothing shows the same page as a missing record, with the menu around it. */
export default function Missing() {
  notFound();
}
