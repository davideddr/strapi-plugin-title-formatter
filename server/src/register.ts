import type { Core } from '@strapi/strapi';
import { PLUGIN_ID } from '../../shared';
import { createDocumentValidation } from './document-validation';

const register = ({ strapi }: { strapi: Core.Strapi }) => {
  strapi.customFields.register({
    name: 'title-formatter',
    plugin: PLUGIN_ID,
    type: 'string',
  });

  strapi.documents.use(createDocumentValidation(strapi) as Parameters<typeof strapi.documents.use>[0]);
};

export default register;
