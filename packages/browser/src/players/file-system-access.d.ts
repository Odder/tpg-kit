// Ambient declarations for the File System Access API bits that aren't in
// the standard lib.dom typings (the permission methods and the directory
// picker). FileSystemDirectoryHandle / FileSystemFileHandle / values() /
// getFileHandle() already ship in lib.dom.

export {};

declare global {
  interface FileSystemHandlePermissionDescriptor {
    mode?: 'read' | 'readwrite';
  }

  interface FileSystemHandle {
    queryPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
    requestPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
  }

  interface FileSystemDirectoryHandle {
    values(): AsyncIterableIterator<FileSystemHandle>;
  }

  interface Window {
    showDirectoryPicker?(options?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: FileSystemHandle | string }): Promise<FileSystemDirectoryHandle>;
  }
}
