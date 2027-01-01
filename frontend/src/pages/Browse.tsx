import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { TaskList as ListChecks, Xmark as X } from "iconoir-react";
import { AnimatePresence, motion } from "framer-motion";
import { useTranslation } from "react-i18next";

import {
    api,
    type Album,
    type BrowseHeader,
    type Playlist,
} from "../api/client";
import { AlbumCard } from "../components/AlbumCard";
import { PlaylistCard } from "../components/PlaylistCard";
import { SelectDownloadsModal } from "../components/SelectDownloadsModal";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { SortButton } from "../components/SortButton";
import { StaggeredList, StaggeredItem } from "../components/StaggeredList";
import { useLibraryPresence } from "../hooks/useLibraryPresence";
import { useCoverTint } from "../hooks/useCoverTint";
import { useSort } from "../hooks/useSort";
import { sortItems, type SortFields, type SortOption } from "../lib/sort";
import { getViewCache, setViewCache } from "../lib/viewCache";

const GRID =
    "grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 gap-y-5 md:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]";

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
    }, [id, storefront]);
    return { data, error };
}

// A curator's or label's head: the page takes its hue from the artwork.
function Header({ kind, item, children }: { kind: string; item: BrowseHeader; children?: React.ReactNode }) {
    useCoverTint(item.artworkTemplate);
    return (
        <header className="pb-1 pt-6">
            <div className="caption mb-1">{kind}</div>
            <h1 className="text-[31px] leading-10 md:text-[34px] md:leading-[42px]">
                {item.name}
            </h1>
            {item.description && (
                <p className="mt-2 line-clamp-3 max-w-3xl text-[15px] text-quiet">
                    {item.description}
                </p>
            )}
            {children}
        </header>
    );
}

function Section({ title, empty, emptyText, children }: { title: string; empty: boolean; emptyText: string; children: React.ReactNode }) {
    return (
        <section>
            <h2 className="section-title">{title}</h2>
            {empty ? (
                <p className="py-2 text-[15px] text-quiet">{emptyText}</p>
            ) : (
                children
            )}
        </section>
    );
}

export function CuratorPage() {
    const { t } = useTranslation();
    const { id } = useParams<{ id: string }>();
    const { data, error } = useBrowse("curator", id, api.curator);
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
        <div className="flex w-full flex-col gap-[var(--gap-section)]">
            {error && <Badge variant="bad">{error}</Badge>}
            {data && (
                <>
                    <Header kind={t("browse.curatorLabel")} item={data.curator} />
                    {playlists.length > 1 && (
                        <div className="list-bar !mb-0">
                            <SortButton value={sort} options={sortOptions} onChange={setSort} />
                        </div>
                    )}
                    <Section
                        title={t("search.playlists")}
                        empty={playlists.length === 0}
                        emptyText={t("library.noPlaylistsFound")}
                    >
                        <StaggeredList className={GRID}>
                            {playlists.map((p) => (
                                <StaggeredItem key={p.id}>
                                    <PlaylistCard playlist={p} />
                                </StaggeredItem>
                            ))}
                        </StaggeredList>
                    </Section>
                </>
            )}
        </div>
    );
}

export function LabelPage() {
    const { t } = useTranslation();
    const { id } = useParams<{ id: string }>();
    const { data, error } = useBrowse("label", id, api.label);
    const [modalOpen, setModalOpen] = useState(false);
    const [queuedCount, setQueuedCount] = useState(0);
    const { isAlbumInLibrary } = useLibraryPresence();

    useEffect(() => {
        if (!queuedCount) return;
        const timer = setTimeout(() => setQueuedCount(0), 6000);
        return () => clearTimeout(timer);
    }, [queuedCount]);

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

    const grid = (list: Album[]) => (
        <StaggeredList className={GRID}>
            {list.map((a) => (
                <StaggeredItem key={a.id}>
                    <AlbumCard album={a} />
                </StaggeredItem>
            ))}
        </StaggeredList>
    );

    return (
        <div className="flex w-full flex-col gap-[var(--gap-section)]">
            <div className="messages">
            <AnimatePresence>
                {queuedCount > 0 && (
                    <motion.div
                        key="queued-banner"
                        initial={{ opacity: 0, y: -8, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -8, scale: 0.98 }}
                        transition={{ type: "spring", stiffness: 420, damping: 28 }}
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
            </AnimatePresence>
            </div>
            {error && <Badge variant="bad">{error}</Badge>}
            {data && (
                <>
                    <Header kind={t("browse.labelLabel")} item={data.label}>
                        {albums.length > 0 && (
                            <div className="mt-4 flex flex-wrap gap-2">
                                <Button variant="primary" onClick={() => setModalOpen(true)} className="min-h-[46px] px-5 text-[15px]">
                                    <ListChecks />
                                    {t("artist.downloadMultiple")}
                                </Button>
                            </div>
                        )}
                    </Header>
                    {albums.length > 1 && (
                        <div className="list-bar !mb-0">
                            <SortButton value={sort} options={sortOptions} onChange={setSort} />
                        </div>
                    )}
                    <Section
                        title={t("browse.latestReleases")}
                        empty={latestReleases.length === 0}
                        emptyText={t("artist.noAlbumsFound")}
                    >
                        {grid(latestReleases)}
                    </Section>
                    {topReleases.length > 0 && (
                        <Section
                            title={t("browse.topReleases")}
                            empty={false}
                            emptyText=""
                        >
                            {grid(topReleases)}
                        </Section>
                    )}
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
