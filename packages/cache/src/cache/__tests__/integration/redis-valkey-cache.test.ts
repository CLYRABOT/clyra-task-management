import { redisCache } from "../../../redis/index.ts";
import { contract } from "../cache-contract.ts";

const silent = { info: () => {}, warn: () => {} };

// Runs when REDIS_URL points at Redis/Valkey (pnpm db:up locally).
contract(
  "Redis/Valkey",
  () => redisCache({ url: process.env.REDIS_URL ?? "", log: silent, prefix: "clyra-test:" }),
  !process.env.REDIS_URL,
);
