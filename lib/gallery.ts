import { getSupabaseBrowserClient } from "./supabase/client";

export type GalleryImage = {
  id: string;
  prompt: string;
  mode: "create" | "edit";
  created_at: string | null;
  sample: boolean;
};

type Cursor = { id: string; created_at: string };

export type GalleryPosition = {
  cursor: Cursor | null;
  realDone: boolean;
  sampleOffset: number;
};

const sampleCount = 60;

export function galleryImageUrl(image: GalleryImage) {
  return image.sample
    ? `https://picsum.photos/seed/personacanvas-${image.id}/800/800`
    : `/api/images/${image.id}`;
}

export async function loadGalleryPage(userId: string | null, position: GalleryPosition, development: boolean, pageSize: 10 | 20) {
  let { cursor, realDone, sampleOffset } = position;
  const images: GalleryImage[] = [];

  if (userId && !realDone) {
    let query = getSupabaseBrowserClient().from("generated_images")
      .select("id, prompt, mode, created_at", { count: "exact" })
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(pageSize);
    if (cursor) {
      query = query.or(`created_at.lt."${cursor.created_at}",and(created_at.eq."${cursor.created_at}",id.lt.${cursor.id})`);
    }
    const { data, error, count } = await query;
    if (error) throw error;
    if (!data || count === null) throw new Error("Gallery page count is unavailable");
    const rows = data;
    images.push(...rows.map((row) => ({ ...row, sample: false })));
    if (rows.length) {
      const last = rows[rows.length - 1];
      cursor = { id: last.id, created_at: last.created_at };
    }
    realDone = count <= rows.length;
  } else if (!userId) {
    realDone = true;
  }

  if (development && realDone) {
    while (images.length < pageSize && sampleOffset < sampleCount) {
      sampleOffset += 1;
      images.push({
        id: String(sampleOffset),
        prompt: "",
        mode: "create",
        created_at: null,
        sample: true,
      });
    }
  }

  return {
    images,
    position: { cursor, realDone, sampleOffset },
    hasMore: !realDone || (development && sampleOffset < sampleCount),
  };
}
