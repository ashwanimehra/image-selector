# Image Selector

Shortlist wedding photos by swiping. Everything runs in your browser, and your photos stay on this computer.

## Start

Open `index.html` in **Chrome or Edge** on a desktop or laptop. Nothing needs installing. Other browsers and phones can't open folders this way, and the app will tell you so.

Keep your photos in their own folder, such as `Pictures/Wedding`. Chrome won't open some top-level folders, such as your home folder or `Downloads` itself.

## Controls

| Action   | Swipe (mouse or touch) | Key  |
|----------|------------------------|------|
| Select   | Right                  | `→`  |
| Discard  | Left                   | `←`  |
| Unsure   | Up                     | `↑`  |
| Undo     |                        | `Backspace` or `Ctrl+Z` |
| Zoom in and out | Scroll wheel, pinch, or trackpad pinch | `+` / `-` |
| Switch between fit and 100% | Double-click or double-tap | `Z` |
| Fullscreen | Button at the bottom right | `F` |

Zoom goes from fit up to 400%. While zoomed, drag or use the arrow keys to move around, and press `Esc` to go back to fit.

In fullscreen the photo fills the screen and the controls fade away when idle; move the pointer to bring them back. `Esc` or `F` exits.

In the final review's full-screen view, `←`/`→` move between photos and `S`, `U`, `D` move a photo to Selected, Unsure or Discarded.

## Photo bar

The bar at the bottom of the sorting screen shows every photo in date order, each marked with its choice. Hover to magnify, and scroll or drag to move along it. Click or tap a photo to go to it, then make a new choice. You then move to the next photo in the bar until you reach the next unsorted one, where normal sorting carries on. **Back to where I left off** returns you there at any time.

## How it behaves

- **Checks first:** before you begin, it shows how many files are supported and not supported. JPEG, PNG and WebP are supported, judged by file content rather than extension.
- **Folder scope:** only files directly in the chosen folder are used. Subfolders are ignored.
- **Order:** photos are sorted by EXIF date taken, or by file modified date if there isn't one.
- **Quality:** the original files are displayed without recompression. 100% means one image pixel per physical screen pixel. Only the review grid uses small previews, which are never saved.
- **Saving:** progress saves after every decision, in this browser. Use the same browser and the same `index.html` location to resume, or choose the same folder again.

## Copying

Copying starts only from the final review. You choose a destination, or use the photos folder by default. It creates `selected/` and `unsure/`; there is no folder for discarded photos. Originals are never moved, changed or deleted.

If you copy again:

- A file with the same name and size is treated as already copied and skipped.
- A different file with the same name is saved as `name (2).jpg`, never overwritten.
- Photos you've since moved to another category are listed for you to remove yourself, as the app never deletes anything.

Copies keep their EXIF data, so their date taken is unchanged, but the browser gives them a new file modified date.
