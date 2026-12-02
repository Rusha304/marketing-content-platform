import { env } from "@/lib/env";

/** The public address of an exported image in the renders bucket (Instagram fetches posts from it). */
export function renderUrl(path: string): string {
  return `${env().NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/renders/${path}`;
}
