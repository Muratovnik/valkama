# The workspace

Valkama's interface is a local web app, served by the listener and shown in a
browser or in the [desktop app](desktop-and-tray.md). Work brings board, list,
and graph views over one Planning read model. Decisions shows choices agents
made on their own. Volumes tracks work and estimates. Analytics reports usage
and quota. Settings holds preferences and the installation's health checks. Memory and session references stay with the work item they
support.

## The live local UI

The UI lives at `http://127.0.0.1:8642/`, in English or Russian, updated over
Server-Sent Events. The question inbox also refreshes every 30 seconds while
visible and when the window regains focus. What the board shows and how it is
worked is in [Kanban planning](planning.md).

## Choosing a project

Choose a space in the top bar. **All projects** includes work without a
project in that space. A project marked **From SIDE**, for example, belongs
to SIDE. Selecting it filters the current space without switching to SIDE.
When creating work, check the project in the form. A task for an external
project opens in that project's home space, shown in the dialog title.
Choosing a parent keeps the task in its parent's space instead.

In a writable space in the main store, open the gear menu and choose
**Add project…**. Search for a registered project or choose **New project
from folder…**. Enter the full local path, check the name and identifier,
then choose **Add to the space**. The project joins the draft. Select the
default project and **Save** to apply the changes. Check the source space
before moving a registered project. If it is the default there and other
projects remain, choose another default in that space first.

## Reading reports

- **Decisions** connects events in time order. Sort by another column to
  compare rows, then sort by date to restore the timeline.
- **Volumes** starts with goals when the period has any. Select another
  section to focus on it or show them all to compare. Switching sections
  keeps the current period and filters.
- In **Analytics**, drag a section by its handle. You can also select the
  handle with a click, a tap or Enter, then move the section up or down
  or restore the original order. Valkama remembers the order on this device.
  In **Pauses**, compare request counts in the chart and switch to the
  table for the cache figures.

## Task finder

Ctrl/Cmd+K finds a task across mapped projects. Results retain their exact store
and space; unavailable sources and truncated results stay visible. Choose **Actions**
or type `>` to open a matching section, open a task or copy its link. The task
commands use the highlighted result, or the open card if the search is blank.
**New work item** opens the current writable board's form and names its destination
before you choose it. Switching back to **Tasks** restores the search.

## Colours for task types

Goals and stages share one colour, purple by default, as they share one icon;
bugs are rose, improvements turquoise and tasks grey-blue, on a type's icon and
word only: state colours stay as they are. Change them under Settings → General →
Task type colors, where goals and stages are the one row "Goal and stage"; a
change applies at once. The choice is kept in `localStorage`, on the device, so a
browser and the desktop app each remember their own.

## Checking a quota polling warning

When Diagnostics reports that the quota poll has no login or repeatedly fails,
open the poll setting from that finding. The switch shows its saved value. After
changing it, return to Diagnostics to run the check again. While the check is
running, or if it fails to load, the last accepted report stays visible.

## Names for accounts

Work is billed to an organization and spent on one of its subscription accounts, which
Valkama reads from the quota's readings. Under Settings → General → Accounts, each
organization the past year saw is listed with its id and its share of agent time, and under
it each of its accounts: its UUID, or, where no reading names one, when its week resets.
You can give an organization or an account a name or clear one. Analytics then labels the
account by that name, and by its organization's name and the start of its id where it has
none of its own, and quota alerts say it. An account two accounts' readings may run under,
because their weeks reset at the same time, says so. In the quota panel, the menu beside an
account's name renames it, adds it to the page's filter and copies its id. Names are kept in Valkama's store, so every browser and the
desktop app say the same one; names a device kept on its own before are moved
there once.

## Memory on a work item

In a task in the primary store, select an attached `mem_` record or `lsn_`
lesson in **Memory**, under **Evidence** in **Relations** or in the task text.
The dialog reads the text from AgentMemory on this machine. Closing it
discards the text.
Valkama keeps the id and label on the task even when AgentMemory is offline.

If the dialog asks for an access key, check that the local AgentMemory
service has set up `~/.agentmemory/secret` for the user running Valkama.
Once the service is available, choose **Retry** in the dialog. A deleted
record or a lesson outside the task's project scope may still be missing.
Searching project documents is separate from reading these attachments.
