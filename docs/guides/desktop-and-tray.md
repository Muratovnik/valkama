# The desktop app and the tray

On Windows, Valkama runs as an application: a desktop window with its own taskbar
entry, and a tray icon that shows while an agent is working. Installing the app
is described in [Installation and setup](installation.md#the-desktop-app-windows);
building it from source is in [Building and development](development.md#the-desktop-app).

## The desktop window

`desktop/` is a thin Electron shell. Its window opens at once, on a starting
page in the workspace's palette and language; behind it the app verifies the
managed launcher, reuses the managed server or starts one, and then shows
Valkama in that window with its own process, taskbar entry and icon. When it
cannot, the same window says why and offers the remedy: a stale managed server
is offered a restart there, and only a listener the launcher proves its own is
ever stopped. It runs `runtime` and `serve` through the stable shim, whose
manifest selects the release pinned from this repository; there is no second
desktop source record or checkout-path fallback. Each step of opening the
window is logged, with its time, to `%TEMP%\valkama-desktop.log`.

With the app installed on Windows, a link to a work item followed from outside a
browser page asks the app to show the card, at first start or in an open window. The
browser tab keeps a link to the same card if the app cannot show it. The window
comes up above what is in use; while you are working elsewhere, Windows keeps the
keyboard there until you click it.
[The address of a work item](../connection-contract.md#the-address-of-a-work-item)
explains when a link starts the app.

## The tray icon

The tray icon appears while an agent holds an MCP session and disappears when
the last one ends, so it answers "is anybody working here right now?". Clicking
it always does something visible. With the desktop app installed it starts the
app and nothing else, and the app decides the rest in its own window. Without
the app it opens a browser, starts the server, offers a restart, or explains the
refusal in a dialog, deciding off the icon's thread. When a listener owned by
the managed shim is older than the launcher's current source, the dialog says
which half drifted and offers to restart it. A listener whose managed process
ownership cannot be verified is refused and left untouched — holding the port
or returning Valkama-shaped JSON is not stop authority. **Restart the server** in
the tray menu waits for the replacement listener to answer before opening the app
or browser. Clicks, the steps they took and how they ended are logged to
`%TEMP%\valkama-tray.log`.

`launcher install` moves the icon along with the session that holds it: its script
restarts from the new release, so two icons can stand side by side for up to two
seconds. An icon hidden from its menu stays hidden.

An icon whose process failed or was ended from Task Manager comes back by itself,
after 5 seconds, then 30, then 2 minutes. After the third restart it stays gone
until another session or release shows it; ten minutes of work start the count
again.

Closing the agent client leaves the window open and its server running. The tray
starts outside the client's Windows job object, so whatever is opened from the icon
is outside it too. A client whose job forbids that keeps the icon and the
window inside; then both close with the client.

Set `VALKAMA_NO_TRAY=1` to turn it off.

## The app's own icon

**Show the Valkama icon by the clock**, under **Settings → Accounts and quota**, is there in
the desktop app and off until you turn it on. While it is on, closing the window leaves
the app running by the clock, and **Open Valkama** in the icon's menu brings it back.
**Remove the icon** there turns the switch off again, and **Quit Valkama** ends the app, with a
server the app itself started and no other.

The icon is a number: the share spent of the quota window closest to its limit, over all
your accounts. Its colour is the forecast for that window. Green lasts to the reset, amber may
run out, red runs out early or is spent already, and white has too few readings for a
forecast. A grey tile is an older reading, or the last one before Valkama stopped answering,
and a dash means there is no reading at all. In a Windows high-contrast theme the icon is
black and white: an inverted tile stands for red, and a line under the number for grey.

Point at the icon for a line per account. When they do not all fit, the last line says how
many are left out.

While questions wait for you, the first line says how many, as **Waiting for your answer** and
the number. The same words in the icon's menu open the questions in the window. It is the
number the side panel shows, a plus after it means there may be more, and a question mark that
it could not be read. With nothing waiting, neither is there. Pointing at the icon reads it
again.

Click the icon for the limits of every account: each window's share, its forecast and
when it resets. The panel opens at the icon, whichever side the taskbar is on, and
closes on <kbd>Esc</kbd>, on a second click or once you go elsewhere. **Analytics** in
it opens the quota's page in the window.

**Keep the limits over other windows**, in the same settings, or **Limits over other
windows** in the icon's menu, shows them in a small window that stays on top and never
takes the keyboard. Drag it by any part. Valkama remembers its place on each monitor:
while its monitor is unplugged it stands on the main one, and goes back when that
monitor returns. The window stands only while the icon does.

Windows first puts a new icon among the hidden ones. Drag it onto the taskbar to keep it
in sight; the app says so once, when its window closes for the first time.

From the keyboard: <kbd>Win</kbd>+<kbd>B</kbd> goes to the notification area, the arrows
choose the icon and <kbd>Enter</kbd> opens its menu, where **Limits** comes first and the
waiting questions second.

One icon stands at a time. While the app's own is up, the session icon above steps aside
within two seconds and comes back when the app's is gone, unless you hid it.

With [collecting all day](../connection-contract.md#collecting-all-day) on, signing in to
Windows starts the app with its icon alone. If the app fails, its icon is started again after
1 minute, then 2, then 5, and then it stays gone until you open the app. An icon you quit
stays gone until you open the app or sign in again.

Quit the app from its icon before installing an update of it.
