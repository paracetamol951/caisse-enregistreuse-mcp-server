import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ResourceNotFoundError, type Server } from '@modelcontextprotocol/server';

export interface GuideTopic {
    id: string;
    title: string;
    steps: [purpose: string, tools: string][];
}

function page(id: string, title: string, text: string) {
    return {
        uri: 'kash://guide/' + id,
        name: 'kash-guide-' + id,
        description: title,
        mimeType: 'text/markdown',
        text: '# ' + title + '\n\n' + text,
    };
}

// Build once from the enabled profile. Never include a grant, user input or shop data.
export function createTaskGuide(config: {
    language?: 'en' | 'fr';
    label: string;
    instructions: string;
    example: string;
    advice: string[];
    topics: GuideTopic[];
    help: string;
}) {
    const { label, instructions, example, advice, topics, help } = config;
    const fr = config.language === 'fr';
    const pages = topics.filter(topic => topic.steps.length).map(({ id, title, steps }) => {
        const rows = steps.map(([purpose, names]) =>
            '- ' + purpose + '\n  ' + names.split(' ').map(tool => '`' + tool + '`').join(' · '));
        return page(id, title, rows.join('\n\n'));
    });
    const index = [
        instructions,
        '',
        '> ' + example,
        '',
        fr ? '## Choisir une tâche' : '## Choose a task',
        ...pages.map(item => '- [' + item.description + '](' + item.uri + ')'),
        '',
        fr ? '## Avant d’appeler un outil' : '## Before calling a tool',
        fr ? '1. Vérifier les paramètres dans tools/list. Un outil visible peut exiger des droits supplémentaires.'
            : '1. Use tools/list for the exact schema. A listed tool can still require permission.',
        ...advice.map((line, i) => (i + 2) + '. ' + line),
        '',
        '[Guide en français](https://caisse.enregistreuse.fr/logiciel-de-caisse-enregistreuse/' + help + ')'
            + ' · [English guide](https://kash.click/cash-register-software/' + help + ')',
    ];
    return {
        instructions: label + '. ' + instructions
            + (fr ? ' Lire kash://guide/start et la rubrique adaptée. Vérifier les paramètres et les droits dans tools/list.'
                : ' Read kash://guide/start and the relevant topic. Check tools/list for current schemas and permissions.'),
        pages: [page('start', fr ? 'Guide pratique — ' + label : label + ' task guide', index.join('\n')), ...pages],
    };
}

export type TaskGuide = ReturnType<typeof createTaskGuide>;

export function registerGuidePages(server: McpServer, pages: TaskGuide['pages']) {
    for (const { name, uri, description, mimeType, text } of pages) {
        server.registerResource(name, uri, { description, mimeType }, () => ({
            contents: [{ uri, mimeType, text }],
        }));
    }
}

// Modern MCP has a single handler per method. Append the optional public dashboard
// to the same dispatcher as the guides, so neither can mask the other.
type Dashboard = {
    uri: string; name: string;
    metadata: { mimeType: string; _meta: Record<string, unknown> };
    read(): Promise<{ contents: {uri: string; mimeType: string; text: string; _meta: Record<string, unknown>}[] }>;
};
export function registerModernGuidePages(server: Server, pages: TaskGuide['pages'], dashboard?: Dashboard) {
    server.setRequestHandler('resources/list', async () => ({
        resources: [
            ...pages.map(({ uri, name, description, mimeType }) => ({ uri, name, description, mimeType })),
            ...(dashboard ? [{ uri: dashboard.uri, name: dashboard.name, ...dashboard.metadata }] : []),
        ],
    }));
    server.setRequestHandler('resources/templates/list', async () => ({ resourceTemplates: [] }));
    server.setRequestHandler('resources/read', async ({ params }) => {
        if (dashboard && params.uri === dashboard.uri) return dashboard.read();
        const item = pages.find(candidate => candidate.uri === params.uri);
        if (!item) throw new ResourceNotFoundError(params.uri);
        const { uri, mimeType, text } = item;
        return { contents: [{ uri, mimeType, text }] };
    });
}
