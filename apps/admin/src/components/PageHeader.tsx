import { PageTitle, type PageTitleProps } from '@/components/PageTitle';

export function PageHeader(props: PageTitleProps) {
  return <header className="page-header"><PageTitle {...props} /></header>;
}
