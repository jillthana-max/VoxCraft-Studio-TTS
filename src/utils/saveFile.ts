/**
 * Saves a file from the page.
 *
 * iPhone/iPad: the system share sheet ("Save to Files" with a rename, LINE, other apps).
 * A plain download there can open Safari's audio player instead. Elsewhere: a normal download.
 */
export interface SaveFileEnv {
  isIos: boolean;
  nav: { canShare?: (data: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };
  download: (blob: Blob, filename: string) => void;
  /** iOS opens the sheet only right after a tap; called when preparing the file took too long. */
  askForTap: (file: File) => void;
}

export const FILE_READY_EVENT = 'voxcraft:file-ready';

export function isIosDevice(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  // iPadOS presents itself as a Mac, but no Mac has a touch screen
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

function plainDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function browserEnv(): SaveFileEnv {
  return {
    isIos: isIosDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
    nav: navigator,
    download: plainDownload,
    askForTap: (file) => window.dispatchEvent(new CustomEvent<File>(FILE_READY_EVENT, { detail: file })),
  };
}

export async function saveFile(blob: Blob, filename: string, env: SaveFileEnv = browserEnv()): Promise<void> {
  const file = new File([blob], filename, { type: blob.type });
  // Files only: iOS saves a title or text as a second file
  const data: ShareData = { files: [file] };
  if (!env.isIos || !env.nav.share || !env.nav.canShare?.(data)) {
    env.download(blob, filename);
    return;
  }
  try {
    await env.nav.share(data);
  } catch (err) {
    const name = (err as { name?: string }).name;
    if (name === 'AbortError' || name === 'InvalidStateError') return; // closed, or a sheet is already open
    if (name === 'NotAllowedError') env.askForTap(file);
    else env.download(blob, filename);
  }
}
