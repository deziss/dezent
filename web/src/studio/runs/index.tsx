/* The runs of the studio: `/runs` lists them, `/runs/$name` is one of them, by its run id. */
import { useParams } from '@tanstack/react-router';
import { List } from './List';
import { One } from './One';

export default function Runs() {
  const { name } = useParams({ strict: false });
  return name ? <One id={name} /> : <List />;
}
