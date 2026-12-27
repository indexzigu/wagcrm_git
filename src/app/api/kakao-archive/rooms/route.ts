import { z } from "zod";
import { listArchiveRooms } from "@/lib/kakao/archive-data";
import { archiveRoute } from "@/lib/kakao/archive-route";

export const GET = archiveRoute(z.object({}), (_input, viewer) => listArchiveRooms(viewer));
