import { z } from "zod";
import { readArchiveMonth } from "@/lib/kakao/archive-data";
import { archiveRoute, roomSchema } from "@/lib/kakao/archive-route";

const schema = roomSchema.extend({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  recordId: z.string().min(1).optional(),
});

export const GET = archiveRoute(schema, ({ source, roomKey, ...at }, viewer) => readArchiveMonth({ source, roomKey }, at, viewer));
