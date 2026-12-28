import { nanoid } from "nanoid";

const store = {
  users: [],
  channels: [],
  videos: [],
  channelItems: [],
  adEvents: [],
  adEventKeys: new Set(),
  revenueLedger: [],
  payouts: [],
  preorders: [],
  contentReports: [],
  pairedDevices: new Map(),
  deviceCastQueue: new Map(),
  splitterDestinations: new Map(),
};

export function getStore() {
  return store;
}

export function createId(prefix) {
  return `${prefix}_${nanoid(10)}`;
}
