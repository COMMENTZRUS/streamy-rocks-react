"use client";

export function ManualVideoPublishForm({ channelSlug }) {
  return (
    <form action="/api/videos" method="post" className="grid">
      <input type="hidden" name="channelSlug" value={channelSlug} />
      <input name="title" placeholder="Video title" required />
      <textarea name="description" placeholder="Description" rows={3} />
      <input name="storageKey" placeholder="Blob storage key or HTTPS URL" required />
      <input type="hidden" name="blobUrl" value="" />
      <button type="submit" className="btn btn-secondary">
        Publish without Blob upload
      </button>
    </form>
  );
}
