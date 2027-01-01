import { useEffect, useState, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useTranslation } from "react-i18next";
import {
  Check,
  Filter,
  Playlist as ListMusic,
  Refresh as RefreshCw,
  UserBadgeCheck as UserRoundCheck,
  Xmark as X,
  RefreshDouble as Loader2,
  Download,
  List,
  ViewGrid,
} from "iconoir-react";

import {
    api,
    artworkUrl,
    type FollowedArtist,
    type FollowedPlaylist,
    type Job,
    type QualityPreference,
    type ReleaseScope,
} from "../api/client";
import { Badge } from "../components/Badge";
import { CategoryChip, CategoryRow } from "../components/CategoryChip";
import { ChoiceRow } from "../components/ChoiceRow";
import { FollowedPlaylistTable } from "../components/FollowedPlaylistTable";
import { CoverCard, LibraryMark } from "../components/CoverCard";
import { Empty } from "../components/Empty";
import { PageAction } from "../components/PageAction";
import { PageTitle } from "../components/PageTitle";
import { ProgressBar } from "../components/ProgressBar";
import { Sketch } from "../components/Sketch";
import { SortButton } from "../components/SortButton";
import { StaggeredItem, StaggeredList } from "../components/StaggeredList";
import type { FollowingArtistState } from "../hooks/useActivityFeed";
import { useFollowingLiveState } from "../hooks/useFollowingLiveState";
import { useDownloadQualityPrompt } from "../hooks/useDownloadQualityPrompt";
import { useQueue } from "../hooks/useQueue";
import { useSort } from "../hooks/useSort";
import { ReleaseScopePicker } from "../components/ReleaseScopePicker";
import { cx } from "../lib/cx";
import { formatRelativeTime } from "../lib/format";
import { sortItems, type SortFields, type SortOption } from "../lib/sort";
import { getViewCache, setViewCache } from "../lib/viewCache";

type FollowTab = "artists" | "playlists";

function isFollowTab(value: string | null): value is FollowTab {
    return value === "artists" || value === "playlists";
}

const VIEW_KEY = "alacarte-following-view";

const nameOf = (item: { name: string }) => item.name;
const PLAYLIST_FIELDS: SortFields<FollowedPlaylist> = {
    name: { kind: "text", of: nameOf },
    followed: { kind: "count", of: (p) => p.followedAt || null },
    missing: { kind: "count", of: (p) => p.missingTrackCount },
};

export function FollowingPage() {
    const { t } = useTranslation();
    const [searchParams, setSearchParams] = useSearchParams();
    const tabParam = searchParams.get("tab");
    const activeTab: FollowTab = isFollowTab(tabParam) ? tabParam : "artists";
    const setActiveTab = (tab: FollowTab) => {
        const next = new URLSearchParams(searchParams);
        if (tab === "artists") next.delete("tab");
        else next.set("tab", tab);
        setSearchParams(next, { replace: true });
    };

    const { followingState, playlistFollowingState } = useFollowingLiveState();
    const { jobs, active, backfill } = useQueue();
    const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt();
    const [listView, setListView] = useState(
        () => localStorage.getItem(VIEW_KEY) === "list",
    );
    const [missingOnly, setMissingOnly] = useState(false);
    const [futureOnlyCount, setFutureOnlyCount] = useState(0);
    const cachedArtists = getViewCache<FollowedArtist[]>("following:artists");
    const cachedPlaylists = getViewCache<FollowedPlaylist[]>("following:playlists");
    const [artists, setArtists] = useState<FollowedArtist[]>(cachedArtists ?? []);
    const [playlists, setPlaylists] = useState<FollowedPlaylist[]>(cachedPlaylists ?? []);
    const [loading, setLoading] = useState(() => !cachedArtists && !cachedPlaylists);
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [queuedCount, setQueuedCount] = useState(0);
    const [updatingScopeId, setUpdatingScopeId] = useState<string | null>(null);
    const [syncingPlaylistId, setSyncingPlaylistId] = useState<string | null>(
        null,
    );
    const activeJobsTotal = active.length;
    // Tracks per playlist that are queued, downloading or waiting for the queue.
    const inQueue = useMemo(() => {
        const counts: Record<string, number> = { ...backfill.playlists };
        for (const j of active) {
            if (j.followedPlaylistId) {
                counts[j.followedPlaylistId] =
                    (counts[j.followedPlaylistId] || 0) + 1;
            }
        }
        return counts;
    }, [active, backfill]);
    const livePlaylists = useMemo(
        () =>
            playlists.map((playlist) => {
                const live = playlistFollowingState[playlist.id];
                if (!live) return playlist;
                const missingTrackCount =
                    live.missingTrackCount ?? playlist.missingTrackCount;
                return {
                    ...playlist,
                    missingTrackCount,
                    totalTrackCount:
                        live.totalTrackCount ?? playlist.totalTrackCount,
                    undownloadableTrackCount:
                        live.undownloadableTrackCount ??
                        playlist.undownloadableTrackCount,
                    fullyDownloaded:
                        missingTrackCount === 0 &&
                        playlist.downloadableTrackCount > 0,
                };
            }),
        [playlists, playlistFollowingState],
    );
    const missingPlaylists = useMemo(
        () => livePlaylists.filter((p) => p.missingTrackCount > 0),
        [livePlaylists],
    );
    const byName: SortOption = { key: "name", label: t("sort.name"), dir: "up" };
    const byFollowed: SortOption = { key: "followed", label: t("sort.followed"), dir: "down", kind: "date" };
    const byMissing: SortOption = { key: "missing", label: t("sort.missing"), dir: "down", kind: "count" };
    const artistOptions: SortOption[] = [
        byName,
        { key: "latest", label: t("sort.latestRelease"), dir: "down", kind: "date" },
        byFollowed,
        byMissing,
    ];
    const playlistOptions = [byName, byFollowed, byMissing];
    const [artistSort, setArtistSort] = useSort("followed-artists", artistOptions);
    const [playlistSort, setPlaylistSort] = useSort("followed-playlists", playlistOptions);
    const shownPlaylists = useMemo(
        () => sortItems(missingOnly ? missingPlaylists : livePlaylists, playlistSort, PLAYLIST_FIELDS, nameOf),
        [missingOnly, missingPlaylists, livePlaylists, playlistSort],
    );
    const missingOf = (a: FollowedArtist) =>
        followingState[a.id]?.missingReleaseCount ?? a.missingReleaseCount;
    const shownArtists = useMemo(() => {
        const fields: SortFields<FollowedArtist> = {
            name: { kind: "text", of: nameOf },
            latest: { kind: "date", of: (a) => a.latestReleaseDate },
            followed: { kind: "count", of: (a) => a.followedAt || null },
            missing: { kind: "count", of: missingOf },
        };
        return sortItems(artists, artistSort, fields, nameOf);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [artists, artistSort, followingState]);
    const anyArtistMissing = artists.some(
        (a) => (a.totalReleaseCount || 0) > 0 && missingOf(a) > 0,
    );
    const showBulkButton = anyArtistMissing || activeJobsTotal > 0;

    const reload = (silent = false) => {
        if (!silent) setLoading(true);
        setError(null);
        Promise.all([api.following(), api.playlistFollowing()])
            .then(([artistResponse, playlistResponse]) => {
                setViewCache("following:artists", artistResponse.artists);
                setViewCache("following:playlists", playlistResponse.playlists);
                setArtists(artistResponse.artists);
                setPlaylists(playlistResponse.playlists);
            })
            .catch((err) => {
                if (!silent) setError(err.message || t("following.errorLoad"));
            })
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        reload(Boolean(cachedArtists || cachedPlaylists));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const unfollow = async (id: string) => {
        const previous = artists;
        setArtists((items) => items.filter((artist) => artist.id !== id));
        try {
            await api.unfollowArtist(id);
            setViewCache("following:artists", previous.filter((artist) => artist.id !== id));
        } catch (err: any) {
            setArtists(previous);
            setError(err.message || t("following.errorUnfollowArtist"));
        }
    };

    const unfollowPlaylist = async (id: string) => {
        const previous = playlists;
        setPlaylists((items) => items.filter((playlist) => playlist.id !== id));
        try {
            await api.unfollowPlaylist(id);
            setViewCache("following:playlists", previous.filter((playlist) => playlist.id !== id));
        } catch (err: any) {
            setPlaylists(previous);
            setError(err.message || t("following.errorUnfollowPlaylist"));
        }
    };

    const syncPlaylist = async (id: string) => {
        setSyncingPlaylistId(id);
        setError(null);
        try {
            const result = await api.syncFollowedPlaylistNow(id);
            if (!result.ok) {
                setError(t("following.errorPlaylistSyncFailed"));
                return;
            }
            if (result.playlist) {
                setPlaylists((items) =>
                    items.map((playlist) =>
                        playlist.id === id ? result.playlist! : playlist,
                    ),
                );
            }
            if (result.queued > 0) {
                setQueuedCount((count) => count + result.queued);
                window.setTimeout(
                    () => setQueuedCount((count) => Math.max(0, count - result.queued)),
                    8000,
                );
            }
        } catch (err: any) {
            setError(err.message || t("following.errorSyncPlaylist"));
        } finally {
            setSyncingPlaylistId(null);
        }
    };

    const downloadPlaylistMissing = async (
        id: string,
        quality?: QualityPreference,
    ) => {
        setSyncingPlaylistId(id);
        setError(null);
        try {
            const result = await api.downloadPlaylistMissing(id, quality);
            if (result.playlist) {
                setPlaylists((items) =>
                    items.map((playlist) =>
                        playlist.id === id ? result.playlist! : playlist,
                    ),
                );
            }
            if (result.queued > 0) {
                setQueuedCount((count) => count + result.queued);
                window.setTimeout(
                    () => setQueuedCount((count) => Math.max(0, count - result.queued)),
                    8000,
                );
            }
        } catch (err: any) {
            setError(err.message || t("following.errorDownloadMissingTracks"));
        } finally {
            setSyncingPlaylistId(null);
        }
    };

    const showListView = (list: boolean) => {
        setListView(list);
        localStorage.setItem(VIEW_KEY, list ? "list" : "cards");
    };

    const updateScope = async (id: string, releaseScope: ReleaseScope) => {
        const previous = artists;
        setUpdatingScopeId(id);
        setError(null);
        setArtists((items) =>
            items.map((artist) =>
                artist.id === id ? { ...artist, releaseScope } : artist,
            ),
        );
        try {
            const response = await api.updateFollowedArtist(id, {
                releaseScope,
            });
            if (response.artist) {
                setArtists((items) =>
                    items.map((artist) =>
                        artist.id === id ? response.artist! : artist,
                    ),
                );
            }
        } catch (err: any) {
            setArtists(previous);
            setError(err.message || t("following.errorUpdateReleaseScope"));
        } finally {
            setUpdatingScopeId(null);
        }
    };

    const runCheck = async () => {
        setChecking(true);
        setError(null);
        try {
            await Promise.all([
                api.runFollowingCheck(),
                api.runPlaylistSync().catch(() => null),
            ]);
            reload();
        } catch (err: any) {
            setError(err.message || t("following.errorCheckNewMusic"));
        } finally {
            setChecking(false);
        }
    };

    const downloadAllMissing = async () => {
        const quality = await chooseDownloadQuality();
        if (quality === false) return;
        try {
            setQueuedCount((await api.downloadMissingReleases(quality)).queued);
        } catch (err: any) {
            setError(err.message || t("following.errorDownloadMissingReleases"));
        }
    };

    return (
        <div className="list-page">
            <div className="messages">
            <AnimatePresence>
                {queuedCount > 0 && (
                    <motion.div
                        key="queued-banner"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="message"
                    >
                        <div>
                            {t("following.queuedPrefix")} <b>{queuedCount}</b>{" "}
                            {t("following.queuedItem", { count: queuedCount })}.{" "}
                            <Link
                                to="/"
                            >
                                {t("following.openActivity")}
                            </Link>
                        </div>
                        <button
                            type="button"
                            onClick={() => setQueuedCount(0)}
                            aria-label={t("following.dismiss")}
                            className="glyph h-9 w-9"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </motion.div>
                )}
                {futureOnlyCount > 0 && (
                    <motion.div
                        key="future-only-banner"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="message"
                    >
                        {t("following.futureOnlyDone", { count: futureOnlyCount })}
                        <button
                            type="button"
                            onClick={() => setFutureOnlyCount(0)}
                            aria-label={t("following.dismiss")}
                            className="glyph h-9 w-9"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </motion.div>
                )}
            </AnimatePresence>
            </div>

            <PageTitle
                tabs={
                    <CategoryRow label={t("following.sectionAriaLabel")}>
                        <CategoryChip
                            label={t("following.tabArtists")}
                            active={activeTab === "artists"}
                            onClick={() => setActiveTab("artists")}
                        />
                        <CategoryChip
                            label={t("following.tabPlaylists")}
                            active={activeTab === "playlists"}
                            onClick={() => setActiveTab("playlists")}
                        />
                    </CategoryRow>
                }
                aside={
                    <PageAction
                        icon={RefreshCw}
                        label={checking ? t("following.checking") : t("following.checkNow")}
                        busy={checking}
                        disabled={checking || loading}
                        onClick={runCheck}
                    />
                }
            >
                {t("following.title")}
            </PageTitle>

            {error && (
                <div className="mb-3.5">
                    <Badge variant="bad">{error}</Badge>
                </div>
            )}

            {activeTab === "artists" && artists.length > 0 && (
                <div className="list-bar">
                    {artists.length > 1 && (
                        <SortButton value={artistSort} options={artistOptions} onChange={setArtistSort} />
                    )}
                    {showBulkButton && (
                        <div className="list-tools">
                            <PageAction
                                icon={activeJobsTotal > 0 ? Loader2 : Download}
                                label={activeJobsTotal > 0 ? t("following.downloading") : t("following.downloadMissing")}
                                busy={activeJobsTotal > 0}
                                disabled={checking || loading || activeJobsTotal > 0}
                                onClick={() => void downloadAllMissing()}
                            />
                        </div>
                    )}
                </div>
            )}
            {activeTab === "playlists" && playlists.length > 0 && (
                <div className="list-bar">
                    <SortButton value={playlistSort} options={playlistOptions} onChange={setPlaylistSort} />
                    <button
                        type="button"
                        aria-pressed={missingOnly}
                        onClick={() => setMissingOnly(!missingOnly)}
                        className={cx("chip list-action select-none", missingOnly ? "on [&>svg]:text-accent" : "!text-quiet")}
                    >
                        <Filter aria-hidden />
                        <span>{t("following.missingOnly")}</span>
                        {missingPlaylists.length > 0 && (
                            <small className="text-[12.5px] tabular-nums text-quiet">{missingPlaylists.length}</small>
                        )}
                    </button>
                    <ChoiceRow className="list-tools -mr-2 !gap-0">
                        <ViewChip label={t("following.viewCards")} icon={ViewGrid} active={!listView} onClick={() => showListView(false)} />
                        <ViewChip label={t("following.viewList")} icon={List} active={listView} onClick={() => showListView(true)} />
                    </ChoiceRow>
                </div>
            )}

            {loading ? (
                <Sketch
                    kind={activeTab === "playlists" && !listView ? "grid" : "rows"}
                    round={activeTab === "artists"}
                />
            ) : activeTab === "artists" ? (
                artists.length === 0 ? (
                    <Empty
                        icon={UserRoundCheck}
                        title={t("following.emptyArtistsTitle")}
                        body={t("following.emptyArtistsBody")}
                    >
                        <Link to="/search" className="pill small quiet">
                            {t("following.emptyArtistsLink")}
                        </Link>
                    </Empty>
                ) : (
                    <StaggeredList className="rows">
                        <AnimatePresence initial={false}>
                            {shownArtists.map((artist) => (
                                <StaggeredItem key={artist.id}>
                                    <ArtistFollowRow
                                        artist={artist}
                                        jobs={jobs}
                                        liveState={followingState[artist.id]}
                                        onUnfollow={() => unfollow(artist.id)}
                                        onScopeChange={(scope) =>
                                            updateScope(artist.id, scope)
                                        }
                                        updatingScope={
                                            updatingScopeId === artist.id
                                        }
                                    />
                                </StaggeredItem>
                            ))}
                        </AnimatePresence>
                    </StaggeredList>
                )
            ) : playlists.length === 0 ? (
                <Empty
                    icon={ListMusic}
                    title={t("following.emptyPlaylistsTitle")}
                    body={t("following.emptyPlaylistsBody")}
                >
                    <Link to="/cloud-library?tab=playlists" className="pill small quiet">
                        {t("following.emptyPlaylistsLink")}
                    </Link>
                </Empty>
            ) : shownPlaylists.length === 0 ? (
                <Empty icon={Filter} title={t("following.nothingMissing")} />
            ) : listView ? (
                <FollowedPlaylistTable
                    playlists={shownPlaylists}
                    inQueue={inQueue}
                    onQueued={setQueuedCount}
                    onFutureOnly={setFutureOnlyCount}
                />
            ) : (
                <StaggeredList className="card-grid">
                    <AnimatePresence initial={false}>
                        {shownPlaylists.map((playlist) => (
                            <StaggeredItem key={playlist.id}>
                                <PlaylistFollowCard
                                    playlist={playlist}
                                    activeJobCount={inQueue[playlist.id] || 0}
                                    syncing={syncingPlaylistId === playlist.id}
                                    onSync={() => syncPlaylist(playlist.id)}
                                    onDownloadMissing={(quality) =>
                                        downloadPlaylistMissing(
                                            playlist.id,
                                            quality,
                                        )
                                    }
                                    onUnfollow={() =>
                                        unfollowPlaylist(playlist.id)
                                    }
                                />
                            </StaggeredItem>
                        ))}
                    </AnimatePresence>
                </StaggeredList>
            )}
            {qualityPrompt}
        </div>
    );
}

function ViewChip({
    label,
    icon: Icon,
    active,
    onClick,
}: {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    active: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            aria-label={label}
            data-hint=""
            aria-pressed={active}
            onClick={onClick}
            className={cx("chip select-none [--chip-inset:8px]", active && "on")}
        >
            <span className="flex items-center gap-1.5">
                <Icon className="h-4 w-4" />
                <span className="max-[539px]:hidden">{label}</span>
            </span>
        </button>
    );
}

function PlaylistFollowCard({
    playlist,
    activeJobCount,
    syncing,
    onSync,
    onDownloadMissing,
    onUnfollow,
}: {
    playlist: FollowedPlaylist;
    activeJobCount: number;
    syncing: boolean;
    onSync: () => void;
    onDownloadMissing: (quality?: QualityPreference) => void;
    onUnfollow: () => void;
}) {
    const { t } = useTranslation();
    const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt();
    const total = playlist.totalTrackCount;
    const missing = playlist.missingTrackCount;
    const undownloadable = playlist.undownloadableTrackCount;
    const complete = missing === 0 && total > 0;
    const state = [
        missing > 0 && total > 0 && t("following.notInLibrary", { count: missing }),
        activeJobCount > 0 && t("following.inQueue", { count: activeJobCount }),
        undownloadable > 0 && t("following.notOnAppleMusic", { count: undownloadable }),
    ]
        .filter(Boolean)
        .join(" · ");
    const synced = playlist.lastCheckedAt
        ? t("following.syncedAt", { time: formatRelativeTime(playlist.lastCheckedAt) })
        : t("following.waitingFirstSync");

    return (
        <div>
            <CoverCard
                to={
                    playlist.libraryId
                        ? `/playlist/library/${playlist.libraryId}`
                        : `/playlist/${playlist.catalogId}`
                }
                artwork={playlist.artworkTemplate}
                fallback={<ListMusic className="h-[34%] w-[34%]" />}
                name={playlist.name}
                mark={complete && <LibraryMark label={t("following.allTracksSaved")} />}
                line={[
                    total > 0 && t("following.trackCount", { count: total }),
                    playlist.curatorName,
                ]
                    .filter(Boolean)
                    .join(" · ")}
            />
            {/* Right under the card's own line, over the room it leaves below. */}
            <div className="md:-mt-1">
            {state && (
                <div
                    className={cx("truncate text-[12.5px] leading-4", missing > 0 ? "text-amber-500" : "text-quiet")}
                    title={state}
                >
                    {state}
                </div>
            )}
            {playlist.lastError && (
                <div className="truncate text-[12.5px] leading-4 text-amber-500" title={playlist.lastError}>
                    {playlist.lastError}
                </div>
            )}
            <div className="truncate text-[12.5px] leading-4 text-quiet">{synced}</div>
            </div>
            {/* The first glyph stands on the cover's edge. */}
            <div className="-ml-2.5 mt-0.5 flex md:-ml-2">
                <button
                    type="button"
                    onClick={onSync}
                    disabled={syncing}
                    aria-label={t("following.syncNow")}
                    data-hint=""
                    className="glyph row-tool shown"
                >
                    <RefreshCw className={syncing ? "animate-spin" : undefined} />
                </button>
                {missing > 0 && activeJobCount === 0 && (
                    <button
                        type="button"
                        onClick={async () => {
                            try {
                                const quality = await chooseDownloadQuality();
                                if (quality === false) return;
                                onDownloadMissing(quality);
                            } catch (err) {
                                console.error(err);
                            }
                        }}
                        aria-label={t("following.downloadMissing")}
                        data-hint=""
                        className="glyph row-tool shown"
                    >
                        <Download />
                    </button>
                )}
                <button
                    type="button"
                    onClick={onUnfollow}
                    aria-label={t("following.unfollow")}
                    data-hint=""
                    className="glyph row-tool shown"
                >
                    <X />
                </button>
            </div>
            {qualityPrompt}
        </div>
    );
}

function ArtistFollowRow({
    artist,
    jobs,
    liveState,
    onUnfollow,
    onScopeChange,
    updatingScope,
}: {
    artist: FollowedArtist;
    jobs: Job[];
    liveState?: FollowingArtistState;
    onUnfollow: () => void;
    onScopeChange: (scope: ReleaseScope) => void;
    updatingScope: boolean;
}) {
    const { t } = useTranslation();
    const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt();
    const artistJobs = useMemo(() => {
        const map = new Map<string, Job>();
        for (const j of jobs) {
            if (j.artistId === artist.id && j.kind === "album" && j.albumId) {
                map.set(j.albumId, j);
            }
        }
        return Array.from(map.values());
    }, [jobs, artist.id]);

    const activeJobs = artistJobs.filter(
        (j) => j.status === "queued" || j.status === "running",
    );
    const finishedJobs = artistJobs.filter(
        (j) => j.status === "done" || j.status === "failed",
    );
    const totalJobs = activeJobs.length + finishedJobs.length;
    const isDownloading = activeJobs.length > 0;
    const progressPercent =
        totalJobs > 0 ? (finishedJobs.length / totalJobs) * 100 : 0;

    const displayMissingCount = Math.max(
        0,
        typeof liveState?.missingReleaseCount === "number"
            ? liveState.missingReleaseCount
            : artist.missingReleaseCount,
    );
    const totalCount = liveState?.totalReleaseCount ?? artist.totalReleaseCount;
    const releaseScope =
        liveState?.releaseScope || artist.releaseScope || "everything";
    const isFullyDownloaded = totalCount > 0 && displayMissingCount === 0;

    const art = artworkUrl(artist.artworkTemplate, 100);
    const href = `/artist/${artist.id}`;
    return (
        <div className="follow-row group">
            <Link to={href} className="row-art plate" tabIndex={-1} aria-hidden>
                {art ? <img src={art} alt="" loading="lazy" decoding="async" /> : <UserRoundCheck />}
            </Link>
            <div className="name">
                <Link to={href} className="truncate">
                    {artist.name}
                </Link>
                <span className="sub">
                    {t("following.releaseCount", { count: totalCount })}
                    {" · "}
                    {isFullyDownloaded ? (
                        <>
                            <Check className="mr-0.5 inline h-3.5 w-3.5 align-[-2px] text-on" aria-hidden />
                            {t("following.complete")}
                        </>
                    ) : (
                        <span className="text-amber-500">
                            {t("following.missingCount", { count: displayMissingCount })}
                        </span>
                    )}
                </span>
            </div>
            <ReleaseScopePicker
                value={releaseScope}
                onChange={onScopeChange}
                compact
                disabled={updatingScope}
                className="scope"
            />
            <div className="dates">
                {artist.latestReleaseDate && (
                    <span>{t("following.latestRelease", { date: artist.latestReleaseDate })}</span>
                )}
                <span>
                    {artist.lastCheckedAt
                        ? t("following.checkedAt", { time: formatRelativeTime(artist.lastCheckedAt) })
                        : t("following.waitingFirstCheck")}
                </span>
            </div>
            <div className="end">
                {isDownloading ? (
                    <span className="flex items-center gap-2 pr-1 text-xs tabular-nums text-quiet">
                        <span className="w-12">
                            <ProgressBar value={progressPercent} />
                        </span>
                        {finishedJobs.length}/{totalJobs}
                    </span>
                ) : (
                    displayMissingCount > 0 && (
                        <button
                            type="button"
                            onClick={async () => {
                                try {
                                    const quality = await chooseDownloadQuality();
                                    if (quality === false) return;
                                    await api.downloadArtistMissingReleases(artist.id, quality);
                                } catch (err) {
                                    console.error(err);
                                }
                            }}
                            aria-label={t("following.downloadMissing")}
                            data-hint=""
                            className="glyph row-tool shown"
                        >
                            <Download />
                        </button>
                    )
                )}
                <button
                    type="button"
                    onClick={onUnfollow}
                    aria-label={t("following.unfollow")}
                    data-hint=""
                    className="glyph row-tool shown"
                >
                    <X />
                </button>
            </div>
            {qualityPrompt}
        </div>
    );
}
