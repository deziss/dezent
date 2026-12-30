/* The Apps page: the connected apps, and one app with its tools. */
import { useParams } from '@tanstack/react-router';
import { AppPage } from './AppPage';
import { AppsList } from './List';

export default function Apps() {
  const { name } = useParams({ strict: false });
  return name ? <AppPage key={name} name={name} /> : <AppsList />;
}
