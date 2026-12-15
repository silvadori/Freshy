import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'src/**/*', '*.ts', '*.js', '!eslint.config.js'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
