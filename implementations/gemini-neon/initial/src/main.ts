import './styles/main.css';
import { IronDirectiveApp } from './ui/app.ts';

const root = document.getElementById('app');
if (root) {
  new IronDirectiveApp(root);
}
