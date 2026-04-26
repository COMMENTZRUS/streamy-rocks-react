import Ajv from "ajv";
import playbackEventSchema from "../../contracts/ecosystem/v1/playback-event.schema.json";
import threadRefSchema from "../../contracts/ecosystem/v1/thread-ref.schema.json";

const ajv = new Ajv({ allErrors: true, strict: false });

const validatePlaybackEventFn = ajv.compile(playbackEventSchema);
const validateThreadRefFn = ajv.compile(threadRefSchema);

export function validatePlaybackEvent(payload) {
  const valid = validatePlaybackEventFn(payload);
  return {
    valid: Boolean(valid),
    errors: validatePlaybackEventFn.errors ?? [],
  };
}

export function validateThreadRef(payload) {
  const valid = validateThreadRefFn(payload);
  return {
    valid: Boolean(valid),
    errors: validateThreadRefFn.errors ?? [],
  };
}

export const STREAMY_CONTRACT_VERSION = "ecosystem/v1";
