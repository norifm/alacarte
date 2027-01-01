import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PagePlus as FileUp, Refresh as RefreshCw, Trash } from "iconoir-react";

import { api, type ImportedFile } from "../api/client";
import { Button } from "../components/Button";
import { Dots } from "../components/Dots";
import { Empty } from "../components/Empty";
import { PageAction } from "../components/PageAction";
import { PageTitle } from "../components/PageTitle";
import i18n from "../i18n";

export function ImportsPage() {
    const { t } = useTranslation();
    const [files, setFiles] = useState<ImportedFile[]>([]);
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [runningFileId, setRunningFileId] = useState<string | null>(null);
    const [removingFileId, setRemovingFileId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const reload = () => {
        setError(null);
        api.importFiles()
            .then((response) => setFiles(response.files))
            .catch((err) => setError(err.message || t("imports.errorLoad")))
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const pickFiles = () => inputRef.current?.click();

    const onFilesChosen = async (
        event: React.ChangeEvent<HTMLInputElement>,
    ) => {
        // FileList is live in chromium/webkit: copy before clearing the input
        const picked = [...(event.target.files ?? [])];
        event.target.value = "";
        if (picked.length === 0) return;
        setUploading(true);
        setError(null);
        try {
            const contents = await Promise.all(
                picked.map(async (file) => ({
                    name: file.name,
                    content: await file.text(),
                })),
            );
            const response = await api.importFilesAdd(contents);
            const broken = response.files.filter((file: any) => file.error);
            if (broken.length > 0) {
                setError(
                    broken
                        .map((file: any) => `${file.name}: ${file.error}`)
                        .join(", ") || t("imports.errorAdd"),
                );
            }
            const list = await api.importFiles();
            setFiles(list.files);
        } catch (err: any) {
            setError(err.message || t("imports.errorAdd"));
        } finally {
            setUploading(false);
        }
    };

    const rerunFile = async (id: string) => {
        setRunningFileId(id);
        setError(null);
        try {
            const response = await api.importFilesRun(id);
            setFiles((items) =>
                items.map((file) => (file.id === id ? response.file : file)),
            );
        } catch (err: any) {
            setError(err.message || t("imports.errorResync"));
        } finally {
            setRunningFileId(null);
        }
    };

    const removeFile = async (id: string) => {
        const previous = files;
        setRemovingFileId(id);
        setFiles((items) => items.filter((file) => file.id !== id));
        try {
            await api.importFilesRemove(id);
        } catch (err: any) {
            setFiles(previous);
            setError(err.message || t("imports.errorRemove"));
        } finally {
            setRemovingFileId(null);
        }
    };

    return (
        <div className="plates">
            <PageTitle
                aside={
                    !loading &&
                    files.length > 0 && (
                        <PageAction
                            icon={FileUp}
                            label={uploading ? t("imports.adding") : t("imports.add")}
                            onClick={pickFiles}
                            disabled={uploading}
                        />
                    )
                }
            >
                {t("imports.title")}
            </PageTitle>

            <input
                ref={inputRef}
                type="file"
                multiple
                accept=".csv,.txt,.tsv,text/plain,text/csv,text/*"
                className="hidden"
                onChange={onFilesChosen}
            />

            {error && (
                <p role="alert" className="mt-[22px] text-[13px] leading-[17px] text-rose-500 [overflow-wrap:anywhere]">
                    {error}
                </p>
            )}

            {loading ? (
                <div className="flex justify-center py-16" aria-label={t("imports.loading")}>
                    <Dots />
                </div>
            ) : files.length === 0 ? (
                <Empty icon={FileUp} title={t("imports.empty")} body={t("imports.emptyBody")}>
                    <Button variant="primary" onClick={pickFiles} disabled={uploading}>
                        {uploading ? t("imports.adding") : t("imports.add")}
                    </Button>
                </Empty>
            ) : (
                <div className="grouped mt-[22px]">
                    {files.map((file) => (
                        <ImportedFileRow
                            key={file.id}
                            file={file}
                            running={runningFileId === file.id}
                            removing={removingFileId === file.id}
                            onRerun={() => rerunFile(file.id)}
                            onRemove={() => removeFile(file.id)}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

function ImportedFileRow({
    file,
    running,
    removing,
    onRerun,
    onRemove,
}: {
    file: ImportedFile;
    running: boolean;
    removing: boolean;
    onRerun: () => void;
    onRemove: () => void;
}) {
    const { t } = useTranslation();
    const counts = file.counts;
    const failed = counts.failed.length;
    const holds = [
        counts.playlists > 0 && t("imports.countsPlaylists", { count: counts.playlists }),
        counts.albums > 0 && t("imports.countsAlbums", { count: counts.albums }),
        counts.songs > 0 && t("imports.countsSongs", { count: counts.songs }),
        counts.artists > 0 && t("imports.countsArtists", { count: counts.artists }),
    ].filter(Boolean);
    const came = [
        file.lastRunAt
            ? t("imports.lastRun", { time: formatRelativeTime(file.lastRunAt) })
            : t("imports.waitingFirstRun"),
        counts.queued > 0 && t("imports.queued", { count: counts.queued }),
        counts.skippedExisting > 0 &&
            t("cloudLibrary.alreadyInLibrary", { count: counts.skippedExisting }),
    ].filter(Boolean);
    const wrong = [
        counts.invalid > 0 && t("imports.invalid", { count: counts.invalid }),
        failed > 0 && t("imports.failed", { count: failed }),
    ].filter(Boolean);
    return (
        <div className="group-row !pr-1.5">
            <FileUp aria-hidden />
            <span className="words">
                <span>{file.name}</span>
                <span className="sub">
                    {holds.length > 0 ? holds.join(" · ") : t("imports.linkCount", { count: counts.links })}
                </span>
                <span className="sub">{came.join(" · ")}</span>
                {wrong.length > 0 && <span className="sub !text-amber-500">{wrong.join(" · ")}</span>}
            </span>
            <span className="flex shrink-0">
                <button
                    type="button"
                    onClick={onRerun}
                    disabled={running || removing}
                    aria-label={running ? t("imports.resyncing") : t("imports.resync")}
                    data-hint=""
                    className="glyph quiet h-10 w-10"
                >
                    <RefreshCw className={running ? "h-5 w-5 animate-spin" : "h-5 w-5"} />
                </button>
                <button
                    type="button"
                    onClick={onRemove}
                    disabled={running || removing}
                    aria-label={t("imports.remove")}
                    data-hint=""
                    className="glyph quiet h-10 w-10"
                >
                    <Trash className="h-5 w-5" />
                </button>
            </span>
        </div>
    );
}

function formatRelativeTime(ts: number) {
    const diff = Date.now() - ts;
    if (diff < 10_000) return i18n.t("following.relativeJustNow");
    if (diff < 60_000)
        return i18n.t("following.relativeSecondsAgo", {
            count: Math.round(diff / 1000),
        });
    if (diff < 3_600_000)
        return i18n.t("following.relativeMinutesAgo", {
            count: Math.round(diff / 60_000),
        });
    if (diff < 86_400_000)
        return i18n.t("following.relativeHoursAgo", {
            count: Math.round(diff / 3_600_000),
        });
    return i18n.t("following.relativeDaysAgo", {
        count: Math.round(diff / 86_400_000),
    });
}
