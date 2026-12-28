import { handleLearningReminders } from "./handler.mjs";

Deno.serve((request: Request) => handleLearningReminders(request, (key: string) => Deno.env.get(key)));
