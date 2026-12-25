# The workspace

Valkama's interface is a local web app, served by the listener and shown in a
browser or in the [desktop app](desktop-and-tray.md). The side panel leads to all of
it. **Home** shows what waits for you and what happened lately. A name under
**Spaces** opens that space as a board, a list or a graph over one Planning read
model. **Agent decisions** lists what agents decided on their own, **Volumes** tracks
work and estimates, and **Analytics** reports usage and quota. **Settings** holds
preferences and the installation's health checks. Memory and session references stay
with the work item they support.

## The live local UI

The UI lives at `http://127.0.0.1:8642/`, in English or Russian, updated over
Server-Sent Events. **Needs my answer** also refreshes every 30 seconds while
visible and when the window regains focus. What the board shows and how it is
worked is in [Kanban planning](planning.md).

## Choosing what to do next

Select **Home** or the Valkama logo. **Waiting for you** shows up to five questions,
sessions stopped in their client and results to accept, from every space. Select one
to answer it, or a session to read its conversation. **Show all** opens the full list
in **Needs my answer**. **Opened recently** returns to the tasks and conversations
you opened last on this device, and **Latest events** tells by
the day what the work came to, lists the replies you have not read, or shows how the
work goes. New rows come on top, and the row under your pointer stays where it is.

To see what waits on one space's board, open **Needs my answer**, then **Question
actions**, and select the space. The list includes questions from shared projects.
To leave out tasks of other spaces, choose **Only this space's own tasks** in the
same menu.

Under **Spaces**, select a card to open that space's board, or to resume it with its
filter if it is already open. **Configure space** on the card opens the space's
settings and its list of projects. **New space** above the cards opens a blank form.
Both need a writable main store. To see the tasks of one project, see
[Choosing a project](#choosing-a-project).

Select **Needs my answer**, then **New** to
[read what the agents answered](planning.md#reading-what-an-agent-answered).

## Keeping a board in reach

1. Select a task on the board or list. It opens in the same group, as does
   a task you follow from a link. An external address uses the active group.
   If the task is already open, its tab comes forward with your unsent edits.
   To keep the board visible, choose **Arrange the selected tab** and then
   **Place on the right** when there is room for two panes.
2. Select the name of the holder's conversation on the card to
   [read it](planning.md#reading-a-session). It opens beside the card when there is
   room. If both panes are occupied, it takes the card's place.
3. Close the conversation to return to the card. Select the board tab to
   continue with the same filter. If the window is too narrow for two panes,
   widening it restores the pair. Navigation moves to the top when the two
   panes need the full width. The side bar returns at the width you chose
   when it fits again or you switch to one pane.

**Back** in the browser returns to the tab, filter and scroll position you left,
and opens a conversation again if you closed it. Refreshing the page keeps this
window's tabs. Another window has tabs of its own.

## Arranging tab groups

Each group has its own strip and selected tab. When you drag a tab, a copy
follows the pointer. The highlighted area previews where it will go.
Press <kbd>Escape</kbd> before releasing to cancel.

- Drop the tab along a strip to choose its position. Drop it in the centre
  of another group to open it there.
- Drop it at the left, right, top or bottom of a group to split that group.
  A split needs room for both groups. Drag a divider or focus it and use
  the arrow keys to give one group more room.
- Moving or closing the last tab in a group gives its space back to the
  neighboring group. The final workspace stays open.

The bold tab marks the current group. Open **Arrange the selected tab**
with <kbd>Enter</kbd> or a tap to split a group, show another tab alongside it or
move a tab without dragging. <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Left</kbd> and
<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Right</kbd> move the focused tab along its
strip. **Show one pane** brings all tabs together. A temporary switch to one strip
when the window gets smaller keeps your layout for when you have room again.

If **Back** hides a board or card while you are filling in a form, choose
its tab to resume. Its close button also brings the form back so you can
finish or cancel it. If you already chose **Create** and the
server confirms it while you are elsewhere, the notification shows the new
reference. Your current tab stays open.

## Arranging the navigation panel

On a wide screen, use **Collapse navigation** or drag the panel's right
edge past its narrowest width to show icons. **Expand navigation** brings
back the width you chose. With focus on that edge, <kbd>Enter</kbd> switches
between the two and the arrow keys adjust the width.

Under **Spaces**, select a name to open its board. The menu beside it configures the
space, adds a project or moves the space in the list.

**Conversations** lists the sessions of every space. Those that need you come first,
then pinned work, then work under way. Select a name to read the conversation, or the
number under it to open its task. The menu beside it opens the session in its client
and pins its task to the top. **Find a conversation or its task** also searches by
space and folder.

To reorder the sections of the panel or your spaces, point at a row and drag its
handle, or select the handle to open its menu. With the row focused,
<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Up</kbd> or
<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Down</kbd> moves it one place. **Restore default
order** resets that list. The order belongs to this browser or desktop app.
Conversations keep an order of their own, which follows their activity.

## Choosing a project

On a board, open **Filters**, select the project under **Project** and choose
**Apply**. New work starts in the project when the filter lets through only one.
In a report, choose a space and one of its projects from the first button of its bar,
which shows the current choice. **All projects** includes work without a project in
that space. Projects of other spaces stand under **From other spaces**, each with the
space it belongs to. Selecting one filters the current space without switching to the
other. When creating work, check the project in the form. A task for an external
project opens in that project's home space, shown in the dialog title.
Choosing a parent keeps the task in its parent's space instead.

In a writable space in the main store, open **Space actions** beside the space's
name and choose **Add project**. Search for a registered project or choose **New project
from folder**. Enter the full local path, check the name and identifier,
then choose **Add to the space**. The project joins the draft. Select the
default project and **Save** to apply the changes. Check the source space
before moving a registered project. If it is the default there and other
projects remain, choose another default in that space first.

## Reading reports

- **Agent decisions** lists what agents decided, newest first. It opens on
  **To check**, the decisions an agent made without asking you. **Assigned** holds
  the work they took up because you gave it to them. Select a column heading to sort
  by it.
- **Volumes** starts with goals when the period has any. Select another
  section to focus on it, or **All sections** to compare. Switching sections
  keeps the current period and filters. Choose **All spaces** to include
  attached stores in the category counts and questions. Reports for one
  space or project are available in the main store.
- In **Analytics**, drag a section by its handle. You can also select the
  handle with a click, a tap or <kbd>Enter</kbd>, then move the section up or down
  or restore the original order. Valkama remembers the order on this device.
  In **Pauses and lost cache**, compare request counts in the chart and switch to the
  table for the cache figures.

## Task finder

**Go to a task**, or <kbd>Ctrl</kbd>+<kbd>K</kbd> (<kbd>⌘</kbd>+<kbd>K</kbd> on macOS),
finds a task across mapped projects. Results retain their exact store and space;
unavailable sources and truncated results stay visible. Choose **Actions** or type `>`
to open a matching section, open a task or copy its link. The task commands use the
highlighted result, or the open card if the search is blank. **New task** opens the
current writable board's form and names its destination before you choose it. Switching
back to **Tasks** restores the search.

If the form loses the response, check the destination for the new item.
Retrying the same draft in the same form retrieves an earlier success or
creates the item once. If you edit the form after an earlier version was
saved, copy your edits before closing the form and apply them to the existing
card. Opening a new form starts a separate submission, even when the words match.

## Colours for task types

Goals and stages share one colour, purple by default, as they share one icon; bugs are
rose, improvements turquoise and tasks grey-blue, on a type's icon and word only: state
colours stay as they are. Change them under **Settings → General → Task type colors**,
where goals and stages are the one row **Goal and stage**; a change applies at once. The
choice is kept in `localStorage`, on the device, so a browser and the desktop app each
remember their own.

## Checking a quota polling warning

When **Settings → Diagnostics** reports that there is no Claude Code sign-in or that
quota requests fail, select **Open quota poll settings** in that finding. The switch
shows its saved value. After changing it, select **Return to diagnostics and check
again**. While the check is running, or if it fails to load, the last accepted report
stays visible.

## Names for accounts

Work is billed to an organization and spent on one of its subscription accounts, which
Valkama reads from the quota's readings. Under **Settings → Accounts and quota**, each
organization the past year saw is listed with its id and its share of agent time, and
under it each of its accounts: its UUID, or, where no reading names one, when its week
resets. You can give an organization or an account a name or clear one. Analytics then
labels the account by that name, and by its organization's name and the start of its id
where it has none of its own, and quota alerts say it. An account two accounts' readings
may run under, because their weeks reset at the same time, says so. In the quota panel,
the menu beside an account's name renames it, adds it to the page's filter and copies
its id. Names are kept in Valkama's store, so every browser and the desktop app say the
same one; names a device kept on its own before are moved there once.

## Memory on a work item

In a task in the primary store, select an attached `mem_` record or `lsn_`
lesson on the **Memory** tab or in the task text.
The dialog reads the text from AgentMemory on this machine. Closing it
discards the text.
Valkama keeps the id and label on the task even when AgentMemory is offline.

If the dialog asks for an access key, check that the local AgentMemory
service has set up `~/.agentmemory/secret` for the user running Valkama.
Once the service is available, choose **Retry** in the dialog. A deleted
record or a lesson outside the task's project scope may still be missing.
Searching project documents is separate from reading these attachments.
