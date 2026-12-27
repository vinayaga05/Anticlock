import type { Locator, Page } from 'playwright';
import type { BrowserWorkflow } from './executor.js';
import type { ClaimedJob } from './runner.js';
import { nativeScheduleFields } from './native-schedule.js';

/** Evidence must come from freshly inspected, same-session Meta UI, never job input. */
export type FacebookScheduleEvidence = {
  timeZone(): Promise<string | null>;
  crossPostDisabled(): Promise<boolean>;
  /** Inspect the platform's scheduled content list for this reviewed job. */
  confirmScheduled(): Promise<boolean>;
};

/** Opt-in integration; callers must provide independently verified Page evidence. */
export function withFacebookNativeSchedule(page:Page,job:ClaimedJob,base:BrowserWorkflow,
    evidence:FacebookScheduleEvidence,allowed:(url:string)=>boolean):BrowserWorkflow {
  if (job.target.platform !== 'facebook' || job.target.scheduleMode !== 'native' || !job.target.scheduledAt || !job.target.zone)
    throw new Error('A reviewed Facebook native schedule is required.');
  const instant=job.target.scheduledAt, zone=job.target.zone;
  const guard=()=>{if (!allowed(page.url())) throw new Error('Facebook tab changed origin.');};
  const unique=async(locator:Locator)=>{guard();const visible=locator.filter({visible:true});
    await visible.first().waitFor({state:'visible',timeout:10000});if (await visible.count() !== 1) throw new Error('Schedule control is ambiguous.');return visible;};
  const fields=async()=>{const observed=await evidence.timeZone();if (!observed) throw new Error('Platform time zone unavailable.');
    return {...nativeScheduleFields(instant,zone,observed),observed};};
  const summary=(date:string,time:string)=>{const [day,month]=date.split(' ');return `${Number(day)} ${month} at ${time}`;};
  const dateInput=()=>page.getByRole('combobox',{name:/^Open Date Picker/});
  const timeInput=()=>page.getByRole('combobox',{name:/^Open Time Picker/});
  const scheduleLater=()=>page.getByRole('radio',{name:'Schedule for later',exact:true});
  let priorConfirmation=false;
  return {
    ...base,
    fill:async()=>{
      await base.fill();const value=await fields();
      await (await unique(page.getByRole('button',{name:'Schedule',exact:true}))).click();
      await unique(page.getByRole('heading',{name:'Scheduling options',exact:true}));
      await (await unique(scheduleLater())).check();
      const date=await unique(dateInput());await date.fill(value.date);await date.press('Tab');
      const time=await unique(timeInput());await time.fill(value.time);await time.press('Tab');
      if (await date.inputValue() !== value.date || await time.inputValue() !== value.time || !(await (await unique(scheduleLater())).isChecked()))
        throw new Error('Platform schedule was not accepted.');
      await (await unique(page.getByRole('button',{name:'Done',exact:true}))).click();
      await unique(page.getByRole('button',{name:summary(value.date,value.time),exact:true}));
    },
    inspect:async(stage)=>{
      const shown=await base.inspect(stage);
      if (stage === 'upload') {
        await fields();
        return {...shown,crossPostDisabled:shown.crossPostDisabled !== false && await evidence.crossPostDisabled()};
      }
      const value=await fields();
      await (await unique(page.getByRole('button',{name:summary(value.date,value.time),exact:true}))).click();
      const date=await unique(dateInput()),time=await unique(timeInput());
      const matches=await date.inputValue() === value.date && await time.inputValue() === value.time && await (await unique(scheduleLater())).isChecked();
      await (await unique(page.getByRole('button',{name:'Close composer dialogue',exact:true}))).click();
      return {...shown,crossPostDisabled:shown.crossPostDisabled !== false && await evidence.crossPostDisabled(),
        scheduledAt:matches?instant:null,zone:matches?value.observed:null};
    },
    submit:async()=>{
      guard();priorConfirmation=await page.getByText('Your post is scheduled.',{exact:true}).filter({visible:true}).count()>0;
      const button=await unique(page.getByRole('button',{name:'Schedule Post',exact:true}));
      if (!(await button.isEnabled())) throw new Error('Schedule action unavailable.');await button.click();
    },
    result:async()=>{
      guard();if (priorConfirmation) return null;
      const confirmation=page.getByText('Your post is scheduled.',{exact:true}).filter({visible:true});
      try {await confirmation.first().waitFor({state:'visible',timeout:90000});} catch {return null;}
      guard();if (await confirmation.count() !== 1) return null;
      await fields();if (!(await evidence.confirmScheduled())) return null;return {status:'scheduled'};
    },
  };
}
