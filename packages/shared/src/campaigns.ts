import { z } from "zod";
import { tags } from "./profile.js";
export const weights = {
  skills: 35,
  fit: 20,
  domain: 15,
  location: 10,
  pay: 10,
  freshness: 10,
};
const amount = z.int().nonnegative().nullish();
const weight = z.int().min(0).max(100);
export const campaignConfig = z
  .strictObject({
    keywords: tags,
    skills: tags,
    employment: tags,
    aliases: z
      .array(
        z.tuple([
          z.string().trim().min(1).max(80).toLowerCase(),
          z.string().trim().min(1).max(80).toLowerCase(),
        ]),
      )
      .max(80),
    intern: amount,
    fulltime: amount,
    weights: z
      .strictObject({
        skills: weight,
        fit: weight,
        domain: weight,
        location: weight,
        pay: weight,
        freshness: weight,
      })
      .refine(
        (w) => Object.values(w).reduce((a, b) => a + b, 0) === 100,
        "Weights must total 100",
      ),
  })
  .refine((c) => {
    const keys = new Set(c.aliases.map((a) => a[0]));
    return (
      keys.size === c.aliases.length && c.aliases.every((a) => !keys.has(a[1]))
    );
  }, "Use unique aliases without chains");
export type Config = z.infer<typeof campaignConfig>;
export const campaignSchema = z.strictObject({
  name: z.string().trim().normalize().min(1).max(80),
  active: z.boolean(),
  config: campaignConfig,
});
export function preset(name: string): Config {
  const mobile = name === "Mobile",
    sde = name === "SDE";
  return {
    keywords: mobile
      ? ["mobile", "flutter", "android"]
      : sde
        ? ["backend", "full stack", "sde"]
        : ["machine learning", "applied ai", "retrieval"],
    skills: mobile
      ? ["flutter", "dart", "android sdk", "firebase", "bloc", "riverpod"]
      : sde
        ? ["node.js", "express", "postgresql", "rest", "testing", "dsa"]
        : ["retrieval", "reranking", "evaluation", "pytorch", "agents"],
    employment: ["intern", "fulltime"],
    aliases: [
      ["node", "node.js"],
      ["rest api", "rest"],
      ["postgres", "postgresql"],
    ],
    weights: { ...weights },
  };
}
