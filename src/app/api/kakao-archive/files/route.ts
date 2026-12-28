import { z } from "zod";
import { listArchiveFiles } from "@/lib/kakao/archive-data";
import { archiveRoute } from "@/lib/kakao/archive-route";

export const GET = archiveRoute(z.object({}), listArchiveFiles);
