import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  TaskList as ListChecks,
  Antenna as Radar,
  UserBadgeCheck as UserRoundCheck,
  UserXmark as UserRoundMinus,
  Xmark as X,
} from "iconoir-react";
import { AnimatePresence, motion } from "framer-motion";
import { useTranslation } from "react-i18next";

import {
    api,
    artworkUrl,
    type Album,
    type Artist as ArtistT,
    type QualityPreference,
    type ReleaseScope,
} from "../api/client";
import { AlbumCard } from "../components/AlbumCard";
import { SelectDownloadsModal } from "../components/SelectDownloadsModal";
import { SortButton } from "../components/SortButton";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Modal } from "../components/Modal";
import { QualityPicker } from "../components/QualityPicker";
import {
    ReleaseScopePicker,
    releaseScopeLabel,
} from "../components/ReleaseScopePicker";
import { useCoverTint } from "../hooks/useCoverTint";
import { useLibraryPresence } from "../hooks/useLibraryPresence";
import { useFollowingLiveState } from "../hooks/useFollowingLiveState";
import { useAppSettings } from "../hooks/useAppSettings";
import { useSort } from "../hooks/useSort";
import { shelves, sortItems, type SortFields, type SortOption } from "../lib/sort";
import { getViewCache, isViewFresh, setViewCache } from "../lib/viewCache";

const SORT_FIELDS: SortFields<Album> = {
    released: { kind: "date", of: (a) => a.releaseDate },
    title: { kind: "text", of: (a) => a.name },
};

export function ArtistPage() {
    const { t } = useTranslation();
    const { id } = useParams<{ id: string }>();
    const artistCacheKey = id ? `artist:${id}` : "";
    const cachedArtistView = artistCacheKey
        ? getViewCache<{ artist: ArtistT; albums: Album[] }>(artistCacheKey)
        : null;
    const [artist, setArtist] = useState<ArtistT | null>(
        cachedArtistView?.artist ?? null,
    );
    useCoverTint(artist?.artworkTemplate);
    const [albums, setAlbums] = useState<Album[]>(
        cachedArtistView?.albums ?? [],
    );
    const [error, setError] = useState<string | null>(null);
    const [modalOpen, setModalOpen] = useState(false);
    const [followModalOpen, setFollowModalOpen] = useState(false);
    const [following, setFollowing] = useState(
        () => Boolean(id && getViewCache<boolean>(`followedArtist:${id}`)),
    );
    const [followSubmitting, setFollowSubmitting] = useState(false);
    const [queuedCount, setQueuedCount] = useState(0);
    const [followBanner, setFollowBanner] = useState<
        null | "followed" | "unfollowed"
    >(null);
    const [unfollowModalOpen, setUnfollowModalOpen] = useState(false);
    const [followQuality, setFollowQuality] =
        useState<QualityPreference>("flac");
    const [followReleaseScope, setFollowReleaseScope] =
        useState<ReleaseScope>("everything");
    const { isAlbumInLibrary } = useLibraryPresence();
    const { followingState } = useFollowingLiveState();
    const appSettings = useAppSettings();
    const sortOptions: SortOption[] = [
        { key: "popular", label: t("sort.popular"), dir: null },
        { key: "released", label: t("sort.released"), dir: "down", kind: "date" },
        { key: "title", label: t("sort.title"), dir: "up" },
    ];
    const [sort, setSort] = useSort("artist", sortOptions);

    useEffect(() => {
        if (!id) return;
        const evt = followingState[id];
        if (!evt) return;
        if (evt.unfollowed) setFollowing(false);
        else if (evt.totalReleaseCount !== undefined) setFollowing(true);
    }, [id, followingState]);

    useEffect(() => {
        if (!queuedCount) return;
        const timer = setTimeout(() => setQueuedCount(0), 6000);
        return () => clearTimeout(timer);
    }, [queuedCount]);

    useEffect(() => {
        if (!followBanner) return;
        const timer = setTimeout(() => setFollowBanner(null), 6000);
        return () => clearTimeout(timer);
    }, [followBanner]);

    useEffect(() => {
        if (followModalOpen && appSettings?.quality)
            setFollowQuality(appSettings.quality);
    }, [followModalOpen, appSettings?.quality]);

    useEffect(() => {
        if (!id) return;
        const key = `artist:${id}`;
        const cached = getViewCache<{ artist: ArtistT; albums: Album[] }>(key);
        if (cached) {
            setArtist(cached.artist);
            setAlbums(cached.albums);
            if (isViewFresh(key)) return;
        } else {
            setArtist(null);
            setAlbums([]);
        }
        let cancelled = false;
        api.artist(id)
            .then((r) => {
                // A discography cut short is asked for again on the next visit.
                if (!r.partial) setViewCache(key, { artist: r.artist, albums: r.albums });
                if (!cancelled) {
                    setArtist(r.artist);
                    setAlbums(r.albums);
                }
            })
            .catch((err) => {
                if (!cancelled && !cached) {
                    setError(err.message || t("artist.loadError"));
                }
            });
        return () => {
            cancelled = true;
        };
    }, [id]);

    useEffect(() => {
        if (!id) return;
        const key = `followedArtist:${id}`;
        const cached = getViewCache<boolean>(key);
        if (cached !== null) setFollowing(cached);
        let cancelled = false;
        api.followedArtist(id)
            .then((r) => {
                const isFollowing = Boolean(r.artist);
                setViewCache(key, isFollowing);
                if (!cancelled) setFollowing(isFollowing);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [id]);

    const sections = useMemo(
        () => shelves(sortItems(albums, sort, SORT_FIELDS, (a) => a.name)),
        [albums, sort],
    );
    // The same releases in the order the page shows them.
    const shownAlbums = useMemo(() => sections.flatMap((s) => s.releases), [sections]);

    const inLibraryAlbums = useMemo(
        () =>
            Object.fromEntries(
                albums.map((album) => [album.id, isAlbumInLibrary(album)]),
            ),
        [albums, isAlbumInLibrary],
    );

    const followArtist = async (downloadNow: boolean) => {
        if (!id) return;
        setFollowSubmitting(true);
        setError(null);
        setFollowModalOpen(false);
        try {
            const quality =
                downloadNow && appSettings?.promptForDownloadQuality
                    ? followQuality
                    : undefined;
            const result = await api.followArtist(
                id,
                downloadNow,
                quality,
                followReleaseScope,
            );
            const isFollowing = Boolean(result.artist);
            setFollowing(isFollowing);
            setViewCache(`followedArtist:${id}`, isFollowing);
            setQueuedCount(result.queued);
            setFollowBanner("followed");
        } catch (err: any) {
            setError(err.message || t("artist.failedToFollow"));
        } finally {
            setFollowSubmitting(false);
        }
    };

    const unfollowArtist = async () => {
        if (!id) return;
        setFollowSubmitting(true);
        setError(null);
        setUnfollowModalOpen(false);
        try {
            await api.unfollowArtist(id);
            setFollowing(false);
            setViewCache(`followedArtist:${id}`, false);
            setFollowBanner("unfollowed");
        } catch (err: any) {
            setError(err.message || t("artist.failedToUnfollow"));
        } finally {
            setFollowSubmitting(false);
        }
    };

    return (
        <div className="artist-page w-full">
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
                            {t("artist.queuedAlbums", { count: queuedCount })}{" "}
                            <Link to="/">{t("artist.openActivity")}</Link>
                        </div>
                        <button
                            type="button"
                            onClick={() => setQueuedCount(0)}
                            aria-label={t("artist.dismiss")}
                            className="glyph h-9 w-9"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </motion.div>
                )}
                {followBanner && (
                    <motion.div
                        key="follow-banner"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className={
                            followBanner === "unfollowed"
                                ? "message"
                                : "message"
                        }
                    >
                        <div>
                            {followBanner === "unfollowed" ? (
                                <>
                                    <b>{artist?.name || t("artist.artistLabel")}</b>{" "}
                                    {t("artist.unfollowed")}
                                </>
                            ) : (
                                <>
                                    <b>{artist?.name || t("artist.artistLabel")}</b>{" "}
                                    {t("artist.isNowFollowed")}{" "}
                                    <Link
                                        to="/following"
                                    >
                                        {t("artist.openFollowing")}
                                    </Link>
                                </>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => setFollowBanner(null)}
                            aria-label={t("artist.dismiss")}
                            className="glyph h-9 w-9"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </motion.div>
                )}
            </AnimatePresence>
            </div>
            {error && <Badge variant="bad">{error}</Badge>}
            {artist && (
                <>
                    {artist.artworkTemplate && <ArtistBanner template={artist.artworkTemplate} />}
                    <header className="artist-head flex flex-col items-center justify-end gap-3 pb-2 text-center md:items-start md:text-left">
                        <div>
                            <h1 className="break-words text-[34px] font-extrabold leading-[1.1] tracking-[-1px] md:text-[44px]">
                                {artist.name}
                            </h1>
                            {artist.genreNames && artist.genreNames.length > 0 && (
                                <div className="caption mt-2">
                                    {artist.genreNames.slice(0, 4).join(" · ")}
                                </div>
                            )}
                        </div>
                        <div className="flex w-full flex-wrap items-center justify-center gap-2.5 md:w-auto md:gap-1.5">
                            {following ? (
                                <Button
                                    onClick={() => setUnfollowModalOpen(true)}
                                    disabled={followSubmitting}
                                    className="min-h-[46px] px-5 text-[15px]"
                                >
                                    <UserRoundMinus className="text-accent" />
                                    {t("artist.unfollow")}
                                </Button>
                            ) : (
                                <Button
                                    onClick={() => setFollowModalOpen(true)}
                                    disabled={followSubmitting}
                                    className="min-h-[46px] px-5 text-[15px]"
                                >
                                    <UserRoundCheck />
                                    {t("artist.follow")}
                                </Button>
                            )}
                            {albums.length > 0 && (
                                <Button
                                    variant="primary"
                                    onClick={() => setModalOpen(true)}
                                    className="min-h-[46px] min-w-[180px] px-5 text-[15px]"
                                >
                                    <ListChecks />
                                    {t("artist.downloadMultiple")}
                                </Button>
                            )}
                        </div>
                    </header>
                    {albums.length > 1 && (
                        <div className="list-bar mt-[var(--gap-section)]">
                            <SortButton value={sort} options={sortOptions} onChange={setSort} />
                        </div>
                    )}
                    {albums.length === 0 && (
                        <p className="py-10 text-center font-medium text-quiet">
                            {t("artist.noAlbumsFound")}
                        </p>
                    )}
                    {sections.map(({ shelf, releases }) => (
                        <section key={shelf} className="mb-[30px]">
                            <h2 className="section-title">{t(`artist.${shelf}`)}</h2>
                            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 gap-y-5 md:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
                                {releases.map((a) => (
                                    <AlbumCard
                                        key={a.id}
                                        album={a}
                                        hideArtist={a.artistId ? a.artistId === artist.id : a.artistName === artist.name}
                                    />
                                ))}
                            </div>
                        </section>
                    ))}
                </>
            )}
            <SelectDownloadsModal
                open={modalOpen}
                onClose={() => setModalOpen(false)}
                artistName={artist?.name || t("artist.artistLabel")}
                albums={shownAlbums}
                inLibraryMap={inLibraryAlbums}
                onQueued={setQueuedCount}
            />
            <Modal
                open={followModalOpen}
                onClose={() => setFollowModalOpen(false)}
                label={t("artist.followArtist")}
                placement="center"
                className="!max-w-[40rem]"
            >
                <div className="p-[var(--pad-dialog)]">
                    <div className="flex items-start gap-4">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center text-quiet">
                            <Radar className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                            <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-quiet">
                                {t("artist.followArtist")}
                            </div>
                            <h2 className="mt-1 text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
                                {artist?.name || t("artist.artistLabel")}
                            </h2>
                            <p className="mt-2 text-sm text-quiet">
                                {t("artist.trackScopeForFutureReleases", {
                                    scope: releaseScopeLabel(followReleaseScope).toLowerCase(),
                                })}
                            </p>
                        </div>
                    </div>
                    <div className="mt-5">
                        <div className="mb-3">
                            <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-quiet">
                                {t("artist.releaseScope")}
                            </div>
                            <div className="mt-1 text-sm text-quiet">
                                {t("artist.chooseWhatToWatch")}
                            </div>
                        </div>
                        <ReleaseScopePicker
                            value={followReleaseScope}
                            onChange={setFollowReleaseScope}
                        />
                    </div>
                    {appSettings?.promptForDownloadQuality && (
                        <div className="mt-5">
                            <div className="mb-3">
                                <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-quiet">
                                    {t("artist.downloadQuality")}
                                </div>
                                <div className="mt-1 text-sm text-quiet">
                                    {t("artist.appliesIfDownloadDiscographyNow")}
                                </div>
                            </div>
                            <QualityPicker
                                value={followQuality}
                                onChange={setFollowQuality}
                            />
                        </div>
                    )}
                    <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button
                            onClick={() => setFollowModalOpen(false)}
                            disabled={followSubmitting}
                            variant="ghost"
                        >
                            {t("artist.cancel")}
                        </Button>
                        <Button
                            onClick={() => followArtist(false)}
                            disabled={followSubmitting}
                        >
                            {t("artist.futureReleasesOnly")}
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => followArtist(true)}
                            disabled={followSubmitting}
                        >
                            {t("artist.downloadMatchingReleases")}
                        </Button>
                    </div>
                </div>
            </Modal>
            <Modal
                open={unfollowModalOpen}
                onClose={() => setUnfollowModalOpen(false)}
                label={t("artist.unfollowArtist")}
                placement="center"
                className="!max-w-[36rem]"
            >
                <div className="p-[var(--pad-dialog)]">
                    <div className="flex items-start gap-4">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center text-quiet">
                            <UserRoundMinus className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                            <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-quiet">
                                {t("artist.unfollowArtist")}
                            </div>
                            <h2 className="mt-1 text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
                                {artist?.name || t("artist.artistLabel")}
                            </h2>
                            <p className="mt-2 text-sm text-quiet">
                                {t("artist.stopWatchingConfirm")}
                            </p>
                        </div>
                    </div>
                    <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button
                            onClick={() => setUnfollowModalOpen(false)}
                            disabled={followSubmitting}
                            variant="ghost"
                        >
                            {t("artist.cancel")}
                        </Button>
                        <Button
                            onClick={unfollowArtist}
                            disabled={followSubmitting}
                            variant="ghost"
                            className="!text-rose-500"
                        >
                            <UserRoundMinus className="h-4 w-4" />
                            {t("artist.unfollow")}
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
}

// The artist's picture across the page's whole width, dissolving into the page's paper; it drifts up slower
// than the page as the page scrolls and fades as it goes.
function ArtistBanner({ template }: { template?: string | null }) {
    const [loaded, setLoaded] = useState(false);
    const ref = useRef<HTMLImageElement | null>(null);
    const src = artworkUrl(template, 1400);
    useEffect(() => {
        const b = ref.current;
        const page = document.getElementById("main");
        const banner = b?.parentElement;
        if (!b || !banner || !page) return;
        const moved = () => {
            const top = page.scrollTop;
            b.style.transform = `translateY(${(top * 0.55).toFixed(1)}px)`;
            banner.style.opacity = String(1 + Math.max(-0.8, -top / b.offsetHeight));
        };
        moved();
        page.addEventListener("scroll", moved, { passive: true });
        return () => page.removeEventListener("scroll", moved);
    }, []);
    return (
        <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 -z-10 artist-banner overflow-hidden"
        >
            {src && (
                <img
                    ref={ref}
                    src={src}
                    alt=""
                    onLoad={() => setLoaded(true)}
                    className={`absolute inset-0 h-full w-full will-change-transform object-cover object-[50%_30%] transition-opacity duration-[400ms] ease-out ${loaded ? "opacity-100" : "opacity-0"}`}
                />
            )}
        </div>
    );
}
