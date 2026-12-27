import { listArchiveAttachments } from "@/lib/kakao/archive-data";
import { archiveRoute, roomSchema } from "@/lib/kakao/archive-route";

export const GET = archiveRoute(roomSchema, listArchiveAttachments);
