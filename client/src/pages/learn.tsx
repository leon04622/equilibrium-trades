import { useState, useEffect, useCallback, useMemo } from "react";
import {
  GraduationCap, PlayCircle, CheckCircle2, Clock,
  ChevronRight, RotateCcw, Film, BookOpen,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { PatternModal } from "@/components/pattern-modal";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { tradingPatterns } from "@/lib/patterns";
import type { PatternDefinition } from "@shared/schema";
import { cn } from "@/lib/utils";
import { useWallet } from "@/lib/wallet-context";
import { useToast } from "@/hooks/use-toast";
import { PlatformWalkthroughPlayer, PublicLessonVideo } from "@/components/platform-walkthrough-player";
import {
  COURSE_MODULES,
  courseLessonById,
  isCourseLessonReady,
  type CourseLessonDef,
} from "@/lib/course-curriculum";

type LessonRow = CourseLessonDef & { completed: boolean };

type ModuleRow = {
  id: string;
  title: string;
  description: string;
  lessons: LessonRow[];
  completed: number;
};

const STORAGE_KEY = "equilibrium_learning_progress";

const getStorageKey = (walletAddress?: string) => {
  return walletAddress ? `${STORAGE_KEY}_${walletAddress.toLowerCase()}` : STORAGE_KEY;
};

const loadProgress = (walletAddress?: string): Set<string> => {
  try {
    const key = getStorageKey(walletAddress);
    const saved = localStorage.getItem(key);
    if (saved) {
      const parsed = JSON.parse(saved);
      return new Set(parsed);
    }
  } catch (e) {
    console.error("Failed to load learning progress:", e);
  }
  return new Set();
};

const saveProgress = (completedLessons: Set<string>, walletAddress?: string | null) => {
  try {
    const key = getStorageKey(walletAddress || undefined);
    localStorage.setItem(key, JSON.stringify(Array.from(completedLessons)));
  } catch (e) {
    console.error("Failed to save learning progress:", e);
  }
};

export default function Learn() {
  const { address } = useWallet();
  const { toast } = useToast();
  const [selectedPattern, setSelectedPattern] = useState<PatternDefinition | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [activeLesson, setActiveLesson] = useState<LessonRow | null>(null);
  const [completedLessonIds, setCompletedLessonIds] = useState<Set<string>>(() => loadProgress(address || undefined));
  const [isInitialized, setIsInitialized] = useState(false);

  useEffect(() => {
    const loaded = loadProgress(address || undefined);
    setCompletedLessonIds(loaded);
    setIsInitialized(true);
  }, [address]);

  useEffect(() => {
    if (isInitialized && completedLessonIds.size >= 0) {
      saveProgress(completedLessonIds, address);
    }
  }, [completedLessonIds, address, isInitialized]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      saveProgress(completedLessonIds, address);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [completedLessonIds, address]);

  const buildModules = useCallback((): ModuleRow[] => {
    return COURSE_MODULES.map((def) => {
      const lessons: LessonRow[] = def.lessonIds.map((lessonId) => {
        const lessonDef = courseLessonById(lessonId);
        if (!lessonDef) {
          return {
            id: lessonId,
            title: lessonId,
            duration: "",
            summary: "",
            completed: completedLessonIds.has(lessonId),
          };
        }
        return {
          ...lessonDef,
          completed: completedLessonIds.has(lessonId),
        };
      });
      return {
        id: def.id,
        title: def.title,
        description: def.description,
        lessons,
        completed: lessons.filter((l) => l.completed).length,
      };
    });
  }, [completedLessonIds]);

  const modules = buildModules();
  const totalLessons = modules.reduce((acc, m) => acc + m.lessons.length, 0);
  const completedLessonsCount = modules.reduce((acc, m) => acc + m.completed, 0);
  const progress = totalLessons ? (completedLessonsCount / totalLessons) * 100 : 0;
  const readyCount = useMemo(
    () => COURSE_MODULES.flatMap((m) => m.lessonIds.map(courseLessonById)).filter((l) => l && isCourseLessonReady(l)).length,
    [],
  );

  const markLessonComplete = (lessonId: string) => {
    const newCompleted = new Set(completedLessonIds);
    newCompleted.add(lessonId);
    setCompletedLessonIds(newCompleted);
    saveProgress(newCompleted, address);
    toast({
      title: "Lesson completed",
      description: "Your progress has been saved.",
    });
  };

  const resetProgress = () => {
    const emptySet = new Set<string>();
    setCompletedLessonIds(emptySet);
    saveProgress(emptySet, address);
    toast({
      title: "Progress reset",
      description: "Your learning progress has been reset.",
    });
  };

  const handleLessonClick = (lesson: LessonRow) => {
    setActiveLesson(lesson);
  };

  return (
    <div className="p-6 space-y-6">
      <Card className="overflow-hidden border-primary/20 bg-gradient-to-br from-primary/10 via-background to-background shadow-lg shadow-primary/5">
        <CardContent className="p-6 md:p-8">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <GraduationCap className="h-8 w-8 text-primary" />
                <h1 className="text-3xl font-display font-bold">Courses</h1>
              </div>
              <p className="max-w-2xl text-muted-foreground">
                Start with the platform walkthrough, then work through SMA, patterns, the ticket, scanner,
                liquidity, and journal. Every lesson is open — drop your own videos into a lesson when you have them.
              </p>
            </div>
            <div className="rounded-2xl border bg-background/80 px-4 py-3 text-sm">
              <p className="font-medium">Progress is saved on this device</p>
              <p className="mt-1 text-muted-foreground">
                If you connect a wallet, progress is stored per wallet as well.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-primary/20" data-testid="course-featured-walkthrough">
        <CardHeader className="pb-2">
          <CardTitle className="text-lg">Start here — how the platform works</CardTitle>
          <p className="text-sm text-muted-foreground">
            Free for everyone. No wallet and no membership gate.
          </p>
        </CardHeader>
        <CardContent>
          <PlatformWalkthroughPlayer showCaption={false} />
        </CardContent>
      </Card>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <GraduationCap className="h-8 w-8 text-primary" />
          <h2 className="text-2xl font-display font-bold">Curriculum</h2>
        </div>
        <p className="text-muted-foreground">
          {modules.length} sections · {totalLessons} lessons · {readyCount} with a video or interactive pattern now.
          The rest show the outline so you can record into them.
        </p>
      </div>

      <Card>
        <CardContent className="p-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex-1">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-xl font-semibold">Your learning progress</h2>
                {completedLessonsCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={resetProgress}
                    className="text-muted-foreground"
                    data-testid="button-reset-progress"
                  >
                    <RotateCcw className="h-4 w-4 mr-1" />
                    Reset
                  </Button>
                )}
              </div>
              <p className="text-muted-foreground mb-4">
                You&apos;ve completed {completedLessonsCount} of {totalLessons} lessons
              </p>
              <Progress
                value={progress}
                className="h-3"
                aria-label="Overall lesson completion"
              />
            </div>
            <div className="flex items-center gap-4">
              <div className="text-center">
                <p className="text-3xl font-bold font-display">{completedLessonsCount}</p>
                <p className="text-xs text-muted-foreground">Completed</p>
              </div>
              <div className="text-center">
                <p className="text-3xl font-bold font-display">{totalLessons - completedLessonsCount}</p>
                <p className="text-xs text-muted-foreground">Remaining</p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-6">
        {modules.map((module, moduleIndex) => {
          const moduleProgress = module.lessons.length
            ? (module.completed / module.lessons.length) * 100
            : 0;

          return (
            <Card key={module.id} data-testid={`course-module-${module.id}`}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className={cn(
                      "flex h-12 w-12 items-center justify-center rounded-xl text-lg font-bold",
                      module.completed === module.lessons.length
                        ? "bg-success/15 text-success"
                        : module.completed > 0
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground",
                    )}
                    >
                      {moduleIndex + 1}
                    </div>
                    <div>
                      <CardTitle className="text-lg">{module.title}</CardTitle>
                      <p className="text-sm text-muted-foreground mt-0.5">
                        {module.description}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-medium">
                      {module.completed}/{module.lessons.length}
                    </p>
                    <p className="text-xs text-muted-foreground">lessons</p>
                  </div>
                </div>
                <Progress
                  value={moduleProgress}
                  className="h-1.5 mt-4"
                  aria-label={`${module.title} module completion`}
                />
              </CardHeader>
              <CardContent className="pt-0">
                <div className="space-y-2">
                  {module.lessons.map((lesson) => {
                    const ready = isCourseLessonReady(lesson);
                    return (
                      <button
                        key={lesson.id}
                        type="button"
                        onClick={() => handleLessonClick(lesson)}
                        className="w-full flex items-center gap-3 p-3 rounded-lg transition-colors text-left hover-elevate cursor-pointer"
                        data-testid={`lesson-${lesson.id}`}
                      >
                        <div className={cn(
                          "flex h-8 w-8 items-center justify-center rounded-lg shrink-0",
                          lesson.completed
                            ? "bg-success/15 text-success"
                            : "bg-primary/15 text-primary",
                        )}
                        >
                          {lesson.completed ? (
                            <CheckCircle2 className="h-4 w-4" />
                          ) : ready ? (
                            <PlayCircle className="h-4 w-4" />
                          ) : (
                            <BookOpen className="h-4 w-4" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className={cn(
                            "text-sm font-medium",
                            lesson.completed && "text-muted-foreground line-through",
                          )}
                          >
                            {lesson.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-0.5">
                            <Clock className="h-3 w-3 text-muted-foreground" />
                            <span className="text-xs text-muted-foreground">{lesson.duration}</span>
                            {lesson.videoPath ? (
                              <Badge variant="secondary" className="text-[10px]">
                                <Film className="mr-1 h-3 w-3" />
                                Video
                              </Badge>
                            ) : null}
                            {lesson.patternId ? (
                              <Badge variant="secondary" className="text-[10px]">
                                Interactive
                              </Badge>
                            ) : null}
                            {!ready ? (
                              <Badge variant="outline" className="text-[10px]">
                                Outline · add video
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Dialog open={!!activeLesson} onOpenChange={(open) => { if (!open) setActiveLesson(null); }}>
        <DialogContent className="flex max-h-[min(90dvh,920px)] w-[calc(100vw-1rem)] max-w-3xl flex-col gap-4 overflow-y-auto">
          {activeLesson ? (
            <>
              <DialogHeader className="text-left">
                <DialogTitle>{activeLesson.title}</DialogTitle>
                <DialogDescription>{activeLesson.summary}</DialogDescription>
              </DialogHeader>
              {activeLesson.videoPath ? (
                <PublicLessonVideo
                  src={activeLesson.videoPath}
                  poster={activeLesson.posterPath}
                  title={activeLesson.title}
                />
              ) : (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground" data-testid="lesson-awaiting-video">
                  Outline is live. When you add the lesson video it will play in this window — no lock and no membership gate.
                </p>
              )}
              {activeLesson.patternId ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const pattern = tradingPatterns.find((p) => p.id === activeLesson.patternId);
                    if (pattern) {
                      setSelectedPattern(pattern);
                      setModalOpen(true);
                    }
                  }}
                >
                  Open pattern card
                </Button>
              ) : null}
              {!activeLesson.completed ? (
                <Button
                  type="button"
                  onClick={() => {
                    markLessonComplete(activeLesson.id);
                    setActiveLesson(null);
                  }}
                  data-testid="button-complete-lesson"
                >
                  Mark lesson complete
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">You have already marked this lesson complete.</p>
              )}
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <PatternModal
        pattern={selectedPattern}
        open={modalOpen}
        onOpenChange={setModalOpen}
      />
    </div>
  );
}
