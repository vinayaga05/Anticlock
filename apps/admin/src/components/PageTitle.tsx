import { Icon, type IconName, type IconTone } from '@/components/Icon';

export type PageTitleProps = {
  title: string;
  icon: IconName;
  tone?: IconTone;
};

export function PageTitle({ title, icon, tone = 'blue' }: PageTitleProps) {
  return (
    <div className="page-header-title">
      <span className="icon-tile" data-tone={tone}><Icon name={icon} size={21} /></span>
      <h1 className="page-title">{title}</h1>
    </div>
  );
}
