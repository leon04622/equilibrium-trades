import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import {
  PLATFORM_WALKTHROUGH_DESCRIPTION,
  PLATFORM_WALKTHROUGH_DURATION,
  PLATFORM_WALKTHROUGH_ID,
  PLATFORM_WALKTHROUGH_PATH,
  PLATFORM_WALKTHROUGH_POSTER,
  PLATFORM_WALKTHROUGH_TITLE,
} from "@shared/platform-walkthrough";
import { cn } from "@/lib/utils";

export function PublicLessonVideo({
  src,
  poster,
  title,
  className,
}: {
  src: string;
  poster?: string;
  title?: string;
  className?: string;
}) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-primary/20 bg-black shadow-lg shadow-primary/5", className)}>
      <video
        data-testid="public-lesson-video"
        className="aspect-video w-full bg-black object-contain"
        src={src}
        poster={poster}
        controls
        playsInline
        preload="metadata"
        title={title}
      >
        <a href={src}>Open the video file</a>
      </video>
    </div>
  );
}

export function PlatformWalkthroughPlayer({
  className,
  showCaption = true,
}: {
  className?: string;
  showCaption?: boolean;
}) {
  return (
    <div className={cn("space-y-3", className)} data-testid="platform-walkthrough">
      <PublicLessonVideo
        src={PLATFORM_WALKTHROUGH_PATH}
        poster={PLATFORM_WALKTHROUGH_POSTER}
        title={PLATFORM_WALKTHROUGH_TITLE}
      />
      {showCaption ? (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">Free · {PLATFORM_WALKTHROUGH_DURATION}</Badge>
            <Link
              to={`/videos#${PLATFORM_WALKTHROUGH_ID}`}
              className="text-xs font-medium text-primary hover:underline"
            >
              Open in Videos
            </Link>
          </div>
          <p className="text-sm font-semibold">{PLATFORM_WALKTHROUGH_TITLE}</p>
          <p className="text-xs text-muted-foreground">{PLATFORM_WALKTHROUGH_DESCRIPTION}</p>
        </div>
      ) : null}
    </div>
  );
}
