import { App, Modal, Setting } from 'obsidian';
import { PRIORITY_CHOICES, priorityChoice, type Reminder, type ReminderList } from './reminders';
import type { ReminderPatch } from './remindersClient';

export interface ReminderModalOptions {
    /** The reminder to edit; leave out to create one. */
    reminder?: Reminder;
    lists: ReminderList[];
    /** List for a new reminder ('' = the Reminders app's default list). */
    defaultListId?: string;
    /** Due date for a new reminder, YYYY-MM-DD. */
    defaultDue?: string;
    /** Saves; resolve false to keep the dialog open (the caller shows the error). */
    onSave: (patch: ReminderPatch) => Promise<boolean>;
    onDelete?: () => Promise<boolean>;
    onOpenInReminders?: () => void;
}

/** Edit or create an Apple Reminder: title, notes, list, due date/time, priority. */
export class ReminderModal extends Modal {
    private title: string;
    private notes: string;
    private listId: string;
    private dueDate: string;
    private dueTime: string;
    private priority: number;
    private saving = false;

    constructor(
        app: App,
        private readonly opts: ReminderModalOptions,
    ) {
        super(app);
        const r = opts.reminder;
        const writable = opts.lists.filter((l) => l.writable);
        const fallback = writable.find((l) => l.id === opts.defaultListId) ?? writable.find((l) => l.isDefault) ?? writable[0];
        this.title = r?.title ?? '';
        this.notes = r?.notes ?? '';
        this.listId = r?.listId ?? fallback?.id ?? '';
        this.dueDate = r ? (r.dueDate ?? '') : (opts.defaultDue ?? '');
        this.dueTime = r?.dueTime ?? '';
        this.priority = priorityChoice(r?.priority ?? 0);
    }

    onOpen(): void {
        const { contentEl, modalEl } = this;
        const r = this.opts.reminder;
        modalEl.addClass('ttv-reminder-modal');
        this.setTitle(r ? 'Edit reminder' : 'New reminder');

        const titleSetting = new Setting(contentEl).setName('Title').addText((t) => {
            t.setValue(this.title).onChange((v) => (this.title = v));
            t.inputEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.isComposing) {
                    e.preventDefault();
                    void this.save();
                }
            });
            window.setTimeout(() => t.inputEl.focus(), 0);
        });
        titleSetting.settingEl.addClass('ttv-reminder-title');

        new Setting(contentEl).setName('Notes').addTextArea((t) => {
            t.setValue(this.notes).onChange((v) => (this.notes = v));
            t.inputEl.rows = 3;
        });

        new Setting(contentEl).setName('List').addDropdown((d) => {
            for (const list of this.opts.lists) {
                if (list.writable || list.id === this.listId) d.addOption(list.id, list.title);
            }
            d.setValue(this.listId).onChange((v) => (this.listId = v));
        });

        const due = new Setting(contentEl).setName('Due');
        const dateInput = due.controlEl.createEl('input', { type: 'date', cls: 'ttv-reminder-date' });
        dateInput.value = this.dueDate;
        const timeInput = due.controlEl.createEl('input', { type: 'time', cls: 'ttv-reminder-time' });
        timeInput.value = this.dueTime;
        timeInput.disabled = !this.dueDate;
        dateInput.addEventListener('input', () => {
            this.dueDate = dateInput.value;
            timeInput.disabled = !this.dueDate;
        });
        timeInput.addEventListener('input', () => (this.dueTime = timeInput.value));
        due.addExtraButton((b) =>
            b
                .setIcon('x')
                .setTooltip('No due date')
                .onClick(() => {
                    dateInput.value = timeInput.value = this.dueDate = this.dueTime = '';
                    timeInput.disabled = true;
                }),
        );
        if (r?.recurrence) due.setDesc(`Repeats ${r.recurrence}. Change the repeat in the Reminders app.`);

        new Setting(contentEl).setName('Priority').addDropdown((d) => {
            for (const p of PRIORITY_CHOICES) d.addOption(String(p.value), p.label);
            d.setValue(String(this.priority)).onChange((v) => (this.priority = Number(v)));
        });

        const footer = new Setting(contentEl);
        footer.settingEl.addClass('ttv-reminder-footer');
        if (r && this.opts.onDelete) {
            footer.addButton((b) =>
                b
                    .setButtonText('Delete')
                    .setWarning()
                    .onClick(async () => {
                        if (await this.opts.onDelete?.()) this.close();
                    }),
            );
        }
        if (r && this.opts.onOpenInReminders) {
            footer.addButton((b) => b.setButtonText('Open in Reminders').onClick(() => this.opts.onOpenInReminders?.()));
        }
        footer.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
        footer.addButton((b) =>
            b
                .setButtonText(r ? 'Save' : 'Add')
                .setCta()
                .onClick(() => void this.save()),
        );
    }

    onClose(): void {
        this.contentEl.empty();
    }

    /** Only the fields that changed (all of them for a new reminder). */
    private patch(): ReminderPatch {
        const r = this.opts.reminder;
        const patch: ReminderPatch = {};
        const title = this.title.trim();
        if (!r || title !== r.title) patch.title = title;
        if (!r ? this.notes !== '' : this.notes !== r.notes) patch.notes = this.notes;
        if (this.listId && (!r || this.listId !== r.listId)) patch.listId = this.listId;
        if (!r || this.priority !== priorityChoice(r.priority)) patch.priority = this.priority;
        const time = this.dueDate ? this.dueTime : '';
        if (!r || this.dueDate !== (r.dueDate ?? '') || time !== (r.dueTime ?? '')) {
            if (this.dueDate) patch.due = time ? { date: this.dueDate, time } : { date: this.dueDate };
            else if (r) patch.due = null;
        }
        return patch;
    }

    private async save(): Promise<void> {
        if (this.saving) return;
        if (!this.title.trim()) return;
        const patch = this.patch();
        if (this.opts.reminder && !Object.keys(patch).length) {
            this.close();
            return;
        }
        this.saving = true;
        try {
            if (await this.opts.onSave(patch)) this.close();
        } finally {
            this.saving = false;
        }
    }
}
