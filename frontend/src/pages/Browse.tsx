import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Playlist as PlaylistIcon, TaskList as ListChecks } from "iconoir-react";
import { useTranslation } from "react-i18next";

import {
    api,
    type Album,
    type Playlist,
} from "../api/client";
import { AlbumCard } from "../components/AlbumCard";
import { PlaylistCard } from "../components/PlaylistCard";
import { SelectDownloadsModal } from "../components/SelectDownloadsModal";
import { LoadFailed, Messages } from "../components/Messages";
import { ReleaseHeader, ReleaseSketch } from "../components/ReleaseHeader";
import { SortButton } from "../components/SortButton";
import { useLibraryPresence } from "../hooks/useLibraryPresence";
import { useSort } from "../hooks/useSort";
import { sortItems, type SortFields, type SortOption } from "../lib/sort";
import { getViewCache, setViewCache } from "../lib/viewCache";

const ALBUM_FIELDS: SortFields<Album> = {
    released: { kind: "date", of: (a) => a.releaseDate },
    title: { kind: "text", of: (a) => a.name },
    artist: { kind: "text", of: (a) => a.artistName },
};
const PLAYLIST_FIELDS: SortFields<Playlist> = { title: { kind: "text", of: (p) => p.name } };

function useBrowse<T>(
    kind: string,
    id: string | undefined,
    load: (id: string, storefront: string | null) => Promise<T>,
) {
    const { t } = useTranslation();
    const storefront = useSearchParams()[0].get("storefront");
    const cacheKey = id ? `browse:${kind}:${id}:${storefront || ""}` : null;
    const cached = cacheKey ? getViewCache<T>(cacheKey, 10 * 60 * 1000) : null;
    const [data, setData] = useState<T | null>(cached);
    const [error, setError] = useState<string | null>(null);
    const [tries, setTries] = useState(0);
    useEffect(() => {
        if (!id || !cacheKey) return;
        let cancelled = false;
        const freshCache = getViewCache<T>(cacheKey, 10 * 60 * 1000);
        setData(freshCache);
        setError(null);
        load(id, storefront)
            .then((r) => {
                setViewCache(cacheKey, r);
                if (!cancelled) setData(r);
            })
            .catch((err) => {
                if (!cancelled && !freshCache) setError(err.message || t("artist.loadError"));
            });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, storefront, tries]);
    return { data, error, retry: () => setTries(tries + 1) };
}

function Section({ title, order, children }: { title: string; order?: React.ReactNode; children: React.ReactNode }) {
    return (
        <section className="detail-section">
            <div className="section-head">
                <h2 className="section-title">{title}</h2>
                {order}
            </div>
            {children}
        </section>
    );
}

export function CuratorPage() {
    const { t } = useTranslation();
    const { id } = useParams<{ id: string }>();
    const { data, error, retry } = useBrowse("curator", id, api.curator);
    const sortOptions: SortOption[] = [
        { key: "default", label: t("sort.default"), dir: null },
        { key: "title", label: t("sort.title"), dir: "up" },
    ];
    const [sort, setSort] = useSort("curator", sortOptions);
    const playlists = useMemo(
        () => sortItems(data?.playlists || [], sort, PLAYLIST_FIELDS, (p) => p.name),
        [data, sort],
    );
    return (
        <div className="w-full">
            {error && <LoadFailed why={error} onRetry={retry} />}
            {!error && !data && <ReleaseSketch kind="grid" />}
            {data && (
                <>
                    <ReleaseHeader
                        artwork={data.curator.artworkTemplate}
                        crop
                        fallback={<PlaylistIcon />}
                        title={data.curator.name}
                        note={data.curator.description}
                        caption={[t("browse.curatorLabel"), t("library.playlistCount", { count: playlists.length })].join(" · ")}
                    />
                    {playlists.length === 0 ? (
                        <p className="py-10 text-center font-medium text-quiet">{t("library.noPlaylistsFound")}</p>
                    ) : (
                        <Section
                            title={t("search.playlists")}
                            order={
                                playlists.length > 1 && (
                                    <SortButton value={sort} options={sortOptions} onChange={setSort} />
                                )
                            }
                        >
                            <div className="card-grid">
                                {playlists.map((p) => (
                                    <PlaylistCard key={p.id} playlist={p} hideCurator={p.curatorName === data.curator.name} />
                                ))}
                            </div>
                        </Section>
                    )}
                </>
            )}
        </div>
    );
}

export function LabelPage() {
    const { t } = useTranslation();
    const { id } = useParams<{ id: string }>();
    const { data, error, retry } = useBrowse("label", id, api.label);
    const [modalOpen, setModalOpen] = useState(false);
    const [queuedCount, setQueuedCount] = useState(0);
    const { isAlbumInLibrary } = useLibraryPresence();

    const sortOptions: SortOption[] = [
        { key: "default", label: t("sort.default"), dir: null },
        { key: "released", label: t("sort.released"), dir: "down", kind: "date" },
        { key: "title", label: t("sort.title"), dir: "up" },
        { key: "artist", label: t("sort.artist"), dir: "up" },
    ];
    const [sort, setSort] = useSort("label", sortOptions);
    const [albums, latestReleases, topReleases] = useMemo(
        () =>
            [data?.albums, data?.latestReleases, data?.topReleases].map((list) =>
                sortItems(list || [], sort, ALBUM_FIELDS, (a) => a.name),
            ),
        [data, sort],
    );

    const inLibraryAlbums = useMemo(
        () => Object.fromEntries(albums.map((a) => [a.id, isAlbumInLibrary(a)])),
        [albums, isAlbumInLibrary],
    );

    const shelvesShown = [
        { title: t("browse.latestReleases"), list: latestReleases },
        { title: t("browse.topReleases"), list: topReleases },
    ].filter(({ list }) => list.length > 0);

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
                ]}
            />
            {error && <LoadFailed why={error} onRetry={retry} />}
            {!error && !data && <ReleaseSketch kind="grid" />}
            {data && (
                <>
                    <ReleaseHeader
                        artwork={data.label.artworkTemplate}
                        crop
                        title={data.label.name}
                        note={data.label.description}
                        caption={[t("browse.labelLabel"), t("artist.releaseCount", { count: albums.length })].join(" · ")}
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
                    {shelvesShown.length === 0 && (
                        <p className="py-10 text-center font-medium text-quiet">{t("artist.noAlbumsFound")}</p>
                    )}
                    {shelvesShown.map(({ title, list }, i) => (
                        <Section
                            key={title}
                            title={title}
                            order={
                                i === 0 &&
                                albums.length > 1 && (
                                    <SortButton value={sort} options={sortOptions} onChange={setSort} />
                                )
                            }
                        >
                            <div className="card-grid">
                                {list.map((a) => (
                                    <AlbumCard key={a.id} album={a} />
                                ))}
                            </div>
                        </Section>
                    ))}
                </>
            )}
            <SelectDownloadsModal
                open={modalOpen}
                onClose={() => setModalOpen(false)}
                artistName={data?.label.name || t("browse.labelLabel")}
                albums={albums}
                inLibraryMap={inLibraryAlbums}
                onQueued={setQueuedCount}
            />
        </div>
    );
}
