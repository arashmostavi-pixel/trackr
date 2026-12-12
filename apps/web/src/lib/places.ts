import { schema } from "@trackr/db";
import { placeOf, type Place } from "@trackr/domain";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { type Ctx, inOrg } from "./context";

export interface PropertyPlace {
  id: string;
  name: string;
  type: string;
  city: string | null;
  address: string | null;
  place: Place | null;
  /** The attachment id of the cover photo, when the property has photos. */
  coverId: string | null;
}

/** Street map tiles: OpenFreeMap by default; MAP_STYLE_URL points elsewhere; MAP_TILES=off keeps every request on this server. */
export function mapStyleUrl(): string | null {
  if (process.env.MAP_TILES === "off") return null;
  return process.env.MAP_STYLE_URL || "https://tiles.openfreemap.org/styles/positron";
}

/** Where each property is, and its cover photo. Row-level security limits it to the organization. */
export async function loadPlaces(ctx: Ctx, ids?: string[]): Promise<PropertyPlace[]> {
  return inOrg(ctx, async (tx) => {
    const props = await tx
      .select({ id: schema.property.id, name: schema.property.name, type: schema.property.type, city: schema.property.city, address: schema.property.address, latitude: schema.property.latitude, longitude: schema.property.longitude, coverPhotoId: schema.property.coverPhotoId })
      .from(schema.property)
      .where(and(isNull(schema.property.deletedAt), ids ? inArray(schema.property.id, ids) : undefined));
    const photos = await tx
      .select({ id: schema.attachment.id, entityId: schema.attachment.entityId })
      .from(schema.attachment)
      .where(and(eq(schema.attachment.entityType, "property"), eq(schema.attachment.kind, "photo"), isNull(schema.attachment.deletedAt)))
      .orderBy(schema.attachment.createdAt);
    return props.map((p) => {
      const mine = photos.filter((x) => x.entityId === p.id);
      return { id: p.id, name: p.name, type: p.type, city: p.city, address: p.address, place: placeOf(p), coverId: mine.find((x) => x.id === p.coverPhotoId)?.id ?? mine[0]?.id ?? null };
    });
  });
}
