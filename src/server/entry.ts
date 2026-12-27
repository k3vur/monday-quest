import { MAX_REQUEST_BODY_BYTES, trustProxy } from "../lib/config.ts";

export default {
  maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
  trustProxy: trustProxy(),
} as const;
