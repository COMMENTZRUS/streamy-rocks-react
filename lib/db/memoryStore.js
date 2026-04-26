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
};

export function getStore() {
  return store;
}

export function createId(prefix) {
  return `${prefix}_${nanoid(10)}`;
}
