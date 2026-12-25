/** A tool's inputs, written with zod, in the form the door lists and checks (gym-mcp.ts). */

import { z } from "zod/v4";

import type { GymTool } from "./gym-mcp";

export function inputOf(shape: z.ZodRawShape): GymTool["input"] {
  const { properties = {}, required } = z.toJSONSchema(z.object(shape), { io: "input" });
  return { type: "object", properties: properties as GymTool["input"]["properties"], ...(required ? { required } : {}) };
}
