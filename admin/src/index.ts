import { getTranslation } from './utils/getTranslation';
import { PLUGIN_ID } from '../../shared';
import { Initializer } from './components/Initializer';
import { PluginIcon } from './components/PluginIcon';
import { prefixPluginTranslations } from './utils/prefixPluginTranslations';

// Minimal view of the admin StrapiApp: the official types reject the custom field settings used below.
interface PluginApp {
  customFields: { register(field: unknown): void };
  registerPlugin(plugin: unknown): void;
  locales: string[];
}

export default {
  register(app: PluginApp) {
    app.customFields.register({
      name: 'title-formatter',
      pluginId: PLUGIN_ID,
      type: 'string',
      icon: PluginIcon,
      intlLabel: {
        id: getTranslation('field.title'),
        defaultMessage: 'Title Formatter',
      },
      intlDescription: {
        id: getTranslation('field.description'),
        defaultMessage: 'Format the title of your content',
      },
      options: {
        advanced: [
          {
            type: 'checkbox',
            name: 'required',
            intlLabel: {
              id: getTranslation('field.required-field'),
              defaultMessage: 'Required field',
            },
            description: {
              id: getTranslation('field.required.description'),
              defaultMessage: "You won't be able to create an entry if this field is empty",
            },
          },
          {
            sectionTitle: {
              id: getTranslation('section.settings'),
              defaultMessage: 'Settings',
            },
            items: [
              {
                type: 'number',
                name: 'options.minLength',
                intlLabel: {
                  id: getTranslation('field.minLength.label'),
                  defaultMessage: 'Minimum length',
                },
                description: {
                  id: getTranslation('field.minLength.description'),
                  defaultMessage: 'Set the minimum length for this field',
                },
                defaultValue: 0,
              },
              {
                type: 'number',
                name: 'options.maxLength',
                intlLabel: {
                  id: getTranslation('field.maxLength.label'),
                  defaultMessage: 'Maximum length',
                },
                description: {
                  id: getTranslation('field.maxLength.description'),
                  defaultMessage: 'Set the maximum length for this field',
                },
                defaultValue: 255,
              },
            ],
          },
          {
            sectionTitle: {
              id: getTranslation('section.formats'),
              defaultMessage: 'Types of format',
            },
            items: [
              {
                name: 'options.enableBold',
                type: 'checkbox',
                intlLabel: {
                  id: getTranslation('field.enableBold.label'),
                  defaultMessage: 'Bold',
                },
                defaultValue: true,
              },
              {
                name: 'options.enableItalic',
                type: 'checkbox',
                intlLabel: {
                  id: getTranslation('field.enableItalic.label'),
                  defaultMessage: 'Italic',
                },
                defaultValue: true,
              },
              {
                name: 'options.enableUnderline',
                type: 'checkbox',
                intlLabel: {
                  id: getTranslation('field.enableUnderline.label'),
                  defaultMessage: 'Underline',
                },
                defaultValue: true,
              },
            ],
          },
          {
            sectionTitle: {
              id: getTranslation('section.output'),
              defaultMessage: 'Output',
            },
            items: [
              {
                name: 'options.output',
                type: 'select',
                intlLabel: {
                  id: getTranslation('field.output.label'),
                  defaultMessage: 'Output format',
                },
                description: {
                  id: getTranslation('field.output.description'),
                  defaultMessage: 'Format in which the value is stored',
                },
                defaultValue: 'html',
                options: [
                  {
                    key: 'html',
                    value: 'html',
                    metadatas: { intlLabel: { id: getTranslation('field.output.html'), defaultMessage: 'HTML' } },
                  },
                  {
                    key: 'markdown',
                    value: 'markdown',
                    metadatas: {
                      intlLabel: { id: getTranslation('field.output.markdown'), defaultMessage: 'Markdown' },
                    },
                  },
                ],
              },
              {
                name: 'options.allowLineBreaks',
                type: 'checkbox',
                intlLabel: {
                  id: getTranslation('field.allowLineBreaks.label'),
                  defaultMessage: 'Allow line breaks',
                },
                description: {
                  id: getTranslation('field.allowLineBreaks.description'),
                  defaultMessage: 'When disabled, line breaks are replaced by spaces',
                },
                defaultValue: true,
              },
            ],
          },
        ],
      },
      components: {
        Input: async () => import(/* webpackChunkName: "title-formatter-input" */ './components/Input'),
      },
    });

    app.registerPlugin({
      id: PLUGIN_ID,
      initializer: Initializer,
      isReady: false,
      name: PLUGIN_ID,
    });
  },

  async registerTrads(app: Pick<PluginApp, 'locales'>) {
    const { locales } = app;

    const importedTranslations = await Promise.all(
      locales.map((locale) => {
        return import(`./translations/${locale}.json`)
          .then(({ default: data }) => {
            return {
              data: prefixPluginTranslations(data, PLUGIN_ID),
              locale,
            };
          })
          .catch(() => {
            return {
              data: {},
              locale,
            };
          });
      }),
    );

    return importedTranslations;
  },
};
