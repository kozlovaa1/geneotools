import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowDown, ArrowLeft } from 'lucide-react';
import { focusRingClassName, primaryButtonClassName } from '@/components/uiStyles';
import { cn } from '@/lib/utils';
import CopyPromptButton from './CopyPromptButton';

export const metadata: Metadata = {
  title: 'Как подключить ИИ-агента к «Древу Жизни» через MCP | GeneoTools',
  description: 'Примеры запросов к генеалогическому дереву, готовый текст для агента и пошаговая настройка GeneoTools MCP.',
};

const repository = 'https://github.com/kozlovaa1/geneotools';
const agentPrompt = `Помоги мне установить и подключить GeneoTools MCP для работы с файлом «Древа Жизни 6» (.atdb).

1. Определи мою ОС и MCP-клиент. Уточни, где взять файл .atdb, если путь ещё не указан. Нужен клиент, который умеет запускать локальные серверы через stdio.
2. Используй репозиторий ${repository}. Проверь Git, Node.js 22 и npm 10. Установи недостающее, если у тебя есть разрешение. Клонируй репозиторий или используй уже скачанную копию. Убедись, что в выбранной версии есть mcp/server.ts, затем выполни npm ci в папке проекта. Если файла сервера нет, попроси указать ветку или локальную копию с MCP.
3. Помоги мне сохранить и закрыть базу в «Древе Жизни», затем создай отдельную копию .atdb. Зарегистрируй сервер geneotools в моём клиенте с командой node и тремя аргументами по порядку: абсолютные пути к node_modules/tsx/dist/cli.mjs, mcp/server.ts и копии .atdb. Остальные подключения сохрани.
4. Перезапусти клиент или попроси меня сделать это. Для проверки вызови search_people с вымышленным именем. Пустой список без ошибки тоже означает, что чтение работает. Сообщи результат проверки. Сохрани исходную базу без изменений и не загружай файл дерева в сторонние сервисы.

Выполни всё, что можешь на моём компьютере. Если для шага нужен мой доступ или действие, объясни, что именно мне сделать.`;

const launchArgs = [
  'C:/projects/geneotools/node_modules/tsx/dist/cli.mjs',
  'C:/projects/geneotools/mcp/server.ts',
  'C:/data/tree-snapshot.atdb',
];
const codexCommand = `codex mcp add geneotools -- node "${launchArgs.join('" "')}"`;
const jsonConfig = JSON.stringify({ mcpServers: { geneotools: { command: 'node', args: launchArgs } } }, null, 2);

const linkClassName = cn(focusRingClassName, 'rounded-sm text-blue-800 underline underline-offset-4 hover:text-blue-950 dark:text-blue-300 dark:hover:text-blue-100');
const sectionTitle = 'text-2xl font-semibold leading-tight tracking-tight text-stone-950 sm:text-3xl dark:text-stone-50';
const stepTitle = 'text-lg font-semibold leading-snug text-stone-950 dark:text-stone-50';

function CodeBlock({ children }: { children: string }) {
  return (
    <pre tabIndex={0} className={cn(focusRingClassName, 'overflow-x-auto rounded-lg border border-stone-200 bg-stone-50 p-4 text-sm leading-6 text-stone-900 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100')}>
      <code>{children}</code>
    </pre>
  );
}

export default function McpPage() {
  return (
    <main className="min-h-screen bg-white font-sans text-stone-700 dark:bg-stone-950 dark:text-stone-300">
      <header className="border-b border-stone-200 bg-stone-50 dark:border-stone-800 dark:bg-stone-900">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <nav aria-label="Навигация GeneoTools" className="py-4">
            <Link href="/" className={cn(focusRingClassName, 'inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-medium text-stone-700 hover:text-stone-950 dark:text-stone-300 dark:hover:text-white')}>
              <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
              На главную GeneoTools
            </Link>
          </nav>
          <div className="grid items-center gap-8 pb-12 pt-4 sm:pb-16 sm:pt-8 lg:grid-cols-[1.05fr_1fr] lg:gap-12">
            <div>
              <h1 className="max-w-xl text-4xl font-semibold leading-[1.08] tracking-tight text-stone-950 sm:text-5xl dark:text-stone-50">
                ИИ-агент для вашего дерева через MCP
              </h1>
              <p className="mt-5 max-w-lg text-base leading-7 sm:text-lg sm:leading-8">
                MCP (Model Context Protocol) — стандарт, через который ИИ-агент подключается к инструментам и данным.
                Сервер GeneoTools запускается на вашем компьютере и позволяет агенту искать сведения в копии базы «Древа Жизни 6».
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
                <a href="#agent" className={cn(primaryButtonClassName, 'min-h-11 px-4')}>
                  Подключить с помощью агента
                  <ArrowDown size={16} strokeWidth={1.5} aria-hidden="true" />
                </a>
                <a href="#install" className={cn(linkClassName, 'inline-flex min-h-11 items-center text-sm font-medium')}>
                  Установить самостоятельно
                </a>
              </div>
            </div>

            <figure className="overflow-hidden rounded-xl border border-blue-200 bg-white dark:border-blue-900 dark:bg-stone-950">
              <figcaption className="border-b border-blue-200 bg-blue-50 px-5 py-3 text-sm font-medium text-blue-950 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-100">
                Что можно спросить у агента
              </figcaption>
              <dl className="divide-y divide-stone-200 px-5 dark:divide-stone-800">
                <div className="py-4">
                  <dt className="font-medium text-stone-950 dark:text-stone-50">«Найди Анну Соколову, родившуюся в 1890 году»</dt>
                  <dd className="mt-1 text-sm leading-6">Поиск персон и просмотр событий в карточке</dd>
                </div>
                <div className="py-4">
                  <dt className="font-medium text-stone-950 dark:text-stone-50">«Покажи, как связаны Анна и Мария Соколовы»</dt>
                  <dd className="mt-1 text-sm leading-6">Цепочка родства по связям, записанным в дереве</dd>
                </div>
                <div className="py-4">
                  <dt className="font-medium text-stone-950 dark:text-stone-50">«Какие источники прикреплены к записи о рождении Анны?»</dt>
                  <dd className="mt-1 text-sm leading-6">Источники, цитаты и сведения о наличии документов</dd>
                </div>
              </dl>
            </figure>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <section id="agent" aria-labelledby="agent-title" className="scroll-mt-6 space-y-4 py-10 sm:py-12">
          <h2 id="agent-title" className={sectionTitle}>Поручите настройку ИИ-агенту</h2>
          <p className="leading-7">
            Скопируйте текст и вставьте его в чат агента, у которого есть доступ к терминалу и файлам на вашем компьютере.
            Например, подойдёт Codex в локальном режиме. Подготовьте путь к файлу дерева и держите «Древо Жизни» под рукой.
          </p>
          <div className="space-y-4 rounded-xl border border-stone-200 bg-stone-50 p-4 sm:p-6 dark:border-stone-800 dark:bg-stone-900">
            <CopyPromptButton text={agentPrompt} />
            <p className="whitespace-pre-wrap wrap-anywhere border-t border-stone-200 pt-4 text-sm leading-6 dark:border-stone-800">{agentPrompt}</p>
          </div>
        </section>

        <section id="install" aria-labelledby="install-title" className="scroll-mt-6 border-t border-stone-200 py-10 sm:py-12 dark:border-stone-800">
          <h2 id="install-title" className={sectionTitle}>Установите самостоятельно</h2>
          <p className="mt-4 leading-7">
            Ниже — установка из GitHub с подключением к Codex. Команды можно вводить в PowerShell на Windows или в терминале macOS и Linux.
          </p>
          <ol className="mt-8 ml-5 list-decimal space-y-8 marker:font-medium">
            <li className="space-y-3 pl-2">
              <h3 className={stepTitle}>Проверьте программы</h3>
              <p className="leading-7">
                Установите <a href="https://git-scm.com/install/" className={linkClassName}>Git</a>, выберите версию 22 на странице загрузки{' '}
                <a href="https://nodejs.org/en/download" className={linkClassName}>Node.js</a> и установите{' '}
                <a href="https://developers.openai.com/codex/cli" className={linkClassName}>Codex CLI</a>, если будете подключать через команду ниже.
                Откройте новый терминал и проверьте версии. Node.js должен показать <code>v22.x.x</code>, npm — <code>10.x.x</code>.
              </p>
              <CodeBlock>{'git --version\nnode --version\nnpm --version'}</CodeBlock>
              <p className="text-sm leading-6">
                Если PowerShell блокирует <code>npm.ps1</code>, используйте <code>npm.cmd</code> во всех командах npm.
              </p>
            </li>
            <li className="space-y-3 pl-2">
              <h3 className={stepTitle}>Скачайте GeneoTools из репозитория</h3>
              <p className="leading-7">Откройте терминал в папке, где хотите хранить GeneoTools, и выполните команды по очереди.</p>
              <CodeBlock>{`git clone ${repository}.git\ncd geneotools\ngit ls-files mcp/server.ts`}</CodeBlock>
              <p className="leading-7">
                Если последняя команда выводит <code>mcp/server.ts</code>, установите зависимости. Пустой вывод означает, что в скачанной версии нет MCP.
                В этом случае потребуется ветка или локальная копия с сервером.
              </p>
              <CodeBlock>{'npm ci\npwd'}</CodeBlock>
              <p className="leading-7">Команда <code>pwd</code> покажет полный путь к папке GeneoTools. Он понадобится при подключении.</p>
            </li>
            <li className="space-y-3 pl-2">
              <h3 className={stepTitle}>Подготовьте копию дерева</h3>
              <p className="leading-7">
                Сохраните изменения и закройте базу в «Древе Жизни 6». Скопируйте файл <code>.atdb</code> в отдельную папку.
                Если хотите проверять наличие фотографий и документов или экспортировать их вместе с базой, положите рядом одноимённую папку{' '}
                <code>.files</code>. Например, <code>tree-snapshot.atdb</code> и <code>tree-snapshot.files</code>.
              </p>
            </li>
            <li className="space-y-3 pl-2">
              <h3 className={stepTitle}>Подключите сервер к агенту</h3>
              <p className="leading-7">
                Замените <code>C:/projects/geneotools</code> в первых двух аргументах на путь к папке GeneoTools, а третий аргумент — на полный путь к копии дерева.
                Оставьте кавычки вокруг путей, чтобы сработали имена с пробелами. В macOS и Linux используйте пути от <code>/</code>.
              </p>
              <CodeBlock>{codexCommand}</CodeBlock>
              <p className="leading-7">
                Выполните <code>codex mcp list</code> и убедитесь, что в списке есть <code>geneotools</code>. Затем перезапустите клиент и откройте новый чат.
                Клиент сам запустит сервер.
              </p>
              <p className="leading-7">
                В приложении Codex можно также добавить сервер в разделе настроек <strong className="font-semibold">MCP servers</strong>.
                Укажите имя <code>geneotools</code>, тип <code>STDIO</code>, команду <code>node</code> и три пути из примера как отдельные аргументы. Сохраните и перезапустите клиент.
              </p>
              <details className="rounded-lg border border-stone-200 p-4 dark:border-stone-800">
                <summary className={cn(focusRingClassName, 'cursor-pointer rounded-sm font-medium text-stone-950 dark:text-stone-50')}>
                  Настройка другого MCP-клиента
                </summary>
                <p className="my-3 leading-7">
                  Клиент должен поддерживать запуск локальной команды через <code>stdio</code>. Если он использует настройки JSON с ключом <code>mcpServers</code>,
                  добавьте туда запись <code>geneotools</code>, сохранив существующие подключения. Замените пути на свои и перезапустите клиент.
                </p>
                <CodeBlock>{jsonConfig}</CodeBlock>
              </details>
            </li>
            <li className="space-y-3 pl-2">
              <h3 className={stepTitle}>Проверьте подключение в чате</h3>
              <p className="leading-7">Отправьте агенту первый запрос. Можно заменить фамилию на известную вам.</p>
              <blockquote className="border-l-2 border-blue-700 pl-4 leading-7 text-stone-950 dark:border-blue-400 dark:text-stone-50">
                Используй GeneoTools MCP и найди до трёх персон по фамилии Иванов. Если совпадений нет, так и скажи.
              </blockquote>
              <p className="leading-7">
                Пустой результат без ошибки означает, что сервер читает базу. Если инструмент недоступен, проверьте, что клиент запущен на том же компьютере,
                что и база. Если клиент не находит <code>node</code>, укажите полный путь к исполняемому файлу Node.js вместо команды <code>node</code>.
                Если сервер сообщает о блокировке, закройте базу в «Древе Жизни», сделайте свежую копию и перезапустите клиент.
              </p>
              <p className="leading-7">
                Для правок сначала попросите предпросмотр. Если результат подходит, попросите сохранить его в новый <code>.atdb</code> и откройте этот файл в «Древе Жизни».
                Чтобы агент увидел новые записи, подключите новую копию и перезапустите клиент.
              </p>
            </li>
          </ol>
        </section>

        <footer className="space-y-4 border-t border-stone-200 py-8 text-sm leading-6 dark:border-stone-800">
          <p>
            GeneoTools читает исходный снимок локально и сохраняет изменения в отдельный файл.
            Ответы инструментов получает MCP-клиент. Если он работает с облачной моделью, найденные сведения могут попасть в контекст этой модели.
          </p>
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            <li><a href={repository} className={linkClassName}>Репозиторий GeneoTools</a></li>
            <li><a href="https://developers.openai.com/codex/mcp" className={linkClassName}>Настройки MCP в Codex</a></li>
            <li><a href="https://modelcontextprotocol.io/docs/getting-started/intro" className={linkClassName}>О протоколе MCP</a></li>
          </ul>
        </footer>
      </div>
    </main>
  );
}
