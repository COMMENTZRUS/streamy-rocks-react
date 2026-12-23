import { redirect } from "next/navigation";
import { getSession } from "../../../../lib/auth/session";
import { getSessionChannel, getChannelBySlug } from "../../../../lib/db/repositories";
import { VideosUploadForm } from "../../../../components/VideosUploadForm";
import { ManualVideoPublishForm } from "../../../../components/ManualVideoPublishForm";
import { PanoramaRfvBoard } from "../../../../components/PanoramaRfvBoard";

export default async function DashboardVideosPage() {
  const session = await getSession();
  if (!session?.privyUserId) {
    redirect("/login");
  }
  const profile = await getSessionChannel(session.privyUserId);
  if (!profile) {
    redirect("/login");
  }
  const data = await getChannelBySlug(profile.channel.slug);

  return (
    <section className="card grid">
      <h3 style={{ margin: 0 }}>Upload videos</h3>
      <p style={{ opacity: 0.85 }}>
        Signed Vercel Blob upload (recommended). Requires login session and <code>BLOB_READ_WRITE_TOKEN</code> on the
        deployment.
      </p>
      <VideosUploadForm channelSlug={profile.channel.slug} />

      <hr style={{ borderColor: "rgba(255,255,255,0.12)", width: "100%" }} />

      <h4 style={{ margin: 0 }}>Advanced: manual storage key / URL</h4>
      <ManualVideoPublishForm channelSlug={profile.channel.slug} />

      <div>
        <h4>Published videos</h4>
        {data?.videos?.length ? (
          <ul>
            {data.videos.map((video) => (
              <li key={video.channel_item_id || video.id}>
                <a href={`/watch/${video.id}`}>{video.title}</a>
              </li>
            ))}
          </ul>
        ) : (
          <p>No videos yet.</p>
        )}
      </div>

      <PanoramaRfvBoard channelSlug={profile.channel.slug} />
    </section>
  );
}
