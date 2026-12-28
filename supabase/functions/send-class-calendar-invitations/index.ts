import { handleClassCalendar } from "./handler.mjs";

Deno.serve((request: Request) => handleClassCalendar(request, (key: string) => Deno.env.get(key)));
