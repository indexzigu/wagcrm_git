import { z } from "zod";
import { searchArchive } from "@/lib/kakao/archive-data";
import { archiveRoute } from "@/lib/kakao/archive-route";

const schema = z.object({
  query: z.string().trim().min(2).max(100),
  kind: z.enum(["talk", "file", "link"]),
  period: z.enum(["all", "quarter", "year"]),
  offset: z.coerce.number().int().min(0).default(0),
});

export const GET = archiveRoute(schema, (input, viewer) => searchArchive(input, viewer));
