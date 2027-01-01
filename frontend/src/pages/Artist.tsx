import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  TaskList as ListChecks,
  User,
  UserBadgeCheck as UserRoundCheck,
  UserXmark as UserRoundMinus,
} from "iconoir-react";
import { useTranslation } from "react-i18next";

import {
    api,
    type Album,
    type Artist as ArtistT,
    type QualityPreference,
    type ReleaseScope,
} from "../api/client";
import { AlbumCard } from "../components/AlbumCard";
import { SelectDownloadsModal } from "../components/SelectDownloadsModal";
import { SortButton } from "../components/SortButton";
import { Button } from "../components/Button";
import { LoadFailed, Messages } from "../components/Messages";
import { Modal } from "../components/Modal";
import { QualityPicker } from "../components/QualityPicker";
import { BodySketch, ReleaseHeader, ReleaseSketch } from "../components/ReleaseHeader";
import { ReleaseScopePicker } from "../components/ReleaseScopePicker";
import { useLibraryPresence } from "../hooks/useLibraryPresence";
import { useFollowingLiveState } from "../hooks/useFollowingLiveState";
import { useAppSettings } from "../hooks/useAppSettings";
import { useSort } from "../hooks/useSort";
import { shelves, sortItems, type SortFields, type SortOption } from "../lib/sort";
import { getViewCache, isViewFresh, known, setViewCache } from "../lib/viewCache";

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
    // Until the artist is read, what the link that opened the page knew.
    const shown = artist ?? known<ArtistT>("artist", id);
    const [albums, setAlbums] = useState<Album[]>(
        cachedArtistView?.albums ?? [],
    );
    const [error, setError] = useState<string | null>(null);
    const [tries, setTries] = useState(0);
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
        setError(null);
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
    }, [id, tries]);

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
        <div className="w-full">
            <Messages
                of={[
                    queuedCount > 0 && {
                        key: "queued",
                        text: (
                            <>
                                {t("artist.queuedAlbums", { count: queuedCount })}{" "}
                                <Link to="/">{t("artist.openActivity")}</Link>
                            </>
                        ),
                        onDismiss: () => setQueuedCount(0),
                    },
                    followBanner && {
                        key: followBanner,
                        text: (
                            <>
                                <b>{shown?.name}</b>{" "}
                                {followBanner === "unfollowed" ? (
                                    t("artist.unfollowed")
                                ) : (
                                    <>
                                        {t("artist.isNowFollowed")}{" "}
                                        <Link to="/following">{t("artist.openFollowing")}</Link>
                                    </>
                                )}
                            </>
                        ),
                        onDismiss: () => setFollowBanner(null),
                    },
                    error && artist && { key: "error", text: error, onDismiss: () => setError(null), bad: true },
                ]}
            />
            {error && !artist && <LoadFailed why={error} onRetry={() => setTries(tries + 1)} />}
            {!error && !shown && <ReleaseSketch kind="grid" />}
            {shown && !(error && !artist) && (
                <>
                    <ReleaseHeader
                        artwork={shown.artworkTemplate || albums[0]?.artworkTemplate}
                        crop
                        fallback={<User />}
                        title={shown.name}
                        pending={!artist}
                        caption={[
                            albums.length > 0 && t("artist.releaseCount", { count: albums.length }),
                            ...(shown.genreNames ?? []).filter((g) => g !== "Music").slice(0, 2),
                        ]
                            .filter(Boolean)
                            .join(" · ")}
                        tools={
                            <button
                                type="button"
                                className="pill plain"
                                onClick={() => (following ? setUnfollowModalOpen(true) : setFollowModalOpen(true))}
                                disabled={followSubmitting}
                            >
                                {following ? <UserRoundMinus className="text-accent" /> : <UserRoundCheck />}
                                {following ? t("artist.unfollow") : t("artist.follow")}
                            </button>
                        }
                    >
                        <button
                            type="button"
                            className="pill"
                            onClick={() => setModalOpen(true)}
                            disabled={albums.length === 0}
                        >
                            <ListChecks />
                            {t("artist.downloadMultiple")}
                        </button>
                    </ReleaseHeader>
                    {!artist && <BodySketch kind="grid" />}
                    {artist && albums.length === 0 && (
                        <p className="py-10 text-center font-medium text-quiet">
                            {t("artist.noAlbumsFound")}
                        </p>
                    )}
                    {sections.map(({ shelf, releases }, i) => (
                        <section key={shelf} className="detail-section">
                            <div className="section-head">
                                <h2 className="section-title">{t(`artist.${shelf}`)}</h2>
                                {i === 0 && albums.length > 1 && (
                                    <SortButton value={sort} options={sortOptions} onChange={setSort} />
                                )}
                            </div>
                            <div className="card-grid">
                                {releases.map((a) => (
                                    <AlbumCard
                                        key={a.id}
                                        album={a}
                                        hideArtist={a.artistId ? a.artistId === shown.id : a.artistName === shown.name}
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
                title={t("artist.followArtist")}
                actions={
                    <>
                        <Button onClick={() => setFollowModalOpen(false)}>{t("artist.cancel")}</Button>
                        <Button onClick={() => followArtist(false)}>{t("artist.futureReleasesOnly")}</Button>
                        <Button onClick={() => followArtist(true)}>{t("artist.downloadMatchingReleases")}</Button>
                    </>
                }
            >
                <p>{t("artist.chooseWhatToWatch")}</p>
                <ReleaseScopePicker value={followReleaseScope} onChange={setFollowReleaseScope} />
                {appSettings?.promptForDownloadQuality && (
                    <>
                        <div>
                            <h3 className="font-medium">{t("artist.downloadQuality")}</h3>
                            <p className="text-quiet">{t("artist.appliesIfDownloadDiscographyNow")}</p>
                        </div>
                        <QualityPicker value={followQuality} onChange={setFollowQuality} />
                    </>
                )}
            </Modal>
            <Modal
                open={unfollowModalOpen}
                onClose={() => setUnfollowModalOpen(false)}
                title={t("artist.unfollowArtist")}
                actions={
                    <>
                        <Button onClick={() => setUnfollowModalOpen(false)} disabled={followSubmitting}>
                            {t("artist.cancel")}
                        </Button>
                        <Button onClick={unfollowArtist} disabled={followSubmitting}>
                            {t("artist.unfollow")}
                        </Button>
                    </>
                }
            >
                <p>{t("artist.stopWatchingConfirm")}</p>
            </Modal>
        </div>
    );
}
