import { notFound } from "next/navigation";
import { WatchPlayer } from "../../../components/WatchPlayer";
import { CastToTvButton } from "../../../components/CastToTvButton";
import { CommentProtocolThread } from "../../../components/CommentProtocolThread";
import { getVideoById } from "../../../lib/db/repositories";
import { getPlaybackSrc } from "../../../lib/video/playback";

export default async function WatchPage({ params }) {
  const { videoId } = await params;
  const data = await getVideoById(videoId);
  if (!data || !data.channel || data.channel.status !== "active") notFound();

  const src = getPlaybackSrc(data.video);

  return (
    <main className="container">
      <WatchPlayer
        videoId={data.video.id}
        channelId={data.channel.id}
        title={data.video.title}
        src={src}
      />
      <CastToTvButton videoId={data.video.id} title={data.video.title} uri={src} />
      <CommentProtocolThread videoId={data.video.id} />
    </main>
  );
}
