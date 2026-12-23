import { notFound } from "next/navigation";
import { getChannelBySlug } from "../../../lib/db/repositories";

export default async function ChannelPage({ params }) {
  const { slug } = await params;
  const data = await getChannelBySlug(slug);
  if (!data || data.channel.status !== "active") notFound();

  return (
    <main className="container grid">
      <section className="card">
        <h1 style={{ marginTop: 0 }}>{data.channel.name}</h1>
        <p>Creator channel powered by Streamy Web + Panorama ads.</p>
      </section>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Videos</h2>
        {data.videos.length === 0 ? (
          <p>No videos published yet.</p>
        ) : (
          <ul>
            {data.videos.map((video) => (
              <li key={video.channel_item_id || video.id}>
                <a href={`/watch/${video.id}`}>{video.title}</a>
                {" "}
                <small style={{ opacity: 0.75 }}>
                  [{video.item_type || "owned_upload"}]
                  {video.source_channel_id && video.source_channel_id !== data.channel.id
                    ? ` from ${video.source_channel_id}`
                    : ""}
                </small>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
