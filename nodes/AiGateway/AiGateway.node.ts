import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import type { GatewayState } from './core/usage/LatencyTracker';
import { modelFields, modelOperations } from './descriptions/ModelDescription';
import { providerFields, providerOperations } from './descriptions/ProviderDescription';
import { CREDENTIAL_TYPES } from './descriptions/shared';
import { textFields, textOperations } from './descriptions/TextDescription';
import { searchModels } from './methods/listSearch';
import { failureOutput, sanitize, toNodeError } from './operations/errors';
import { executeHealthCheck } from './operations/health';
import { executeGetModels } from './operations/model';
import { executeText } from './operations/text';

export class AiGateway implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'AI Gateway',
		name: 'aiGateway',
		icon: { light: 'file:aiGateway.svg', dark: 'file:aiGateway.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Call OpenAI, Anthropic, Google Gemini, Groq and DeepSeek through one interface, with routing, retries, fallback and usage tracking',
		defaults: { name: 'AI Gateway' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		// A gateway calls several providers in one execution (that is what fallback is), so it
		// needs one credential per provider at the same time. Each credential is shown only
		// when its provider is selected.
		credentials: [
			{
				name: CREDENTIAL_TYPES.openai,
				required: true,
				displayOptions: { show: { provider: ['openai'] } },
			},
			{
				name: CREDENTIAL_TYPES.anthropic,
				required: true,
				displayOptions: { show: { provider: ['anthropic'] } },
			},
			{
				name: CREDENTIAL_TYPES.gemini,
				required: true,
				displayOptions: { show: { provider: ['gemini'] } },
			},
			{
				name: CREDENTIAL_TYPES.groq,
				required: true,
				displayOptions: { show: { provider: ['groq'] } },
			},
			{
				name: CREDENTIAL_TYPES.deepseek,
				required: true,
				displayOptions: { show: { provider: ['deepseek'] } },
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Model', value: 'model' },
					{ name: 'Provider', value: 'provider' },
					{ name: 'Text', value: 'text' },
				],
				default: 'text',
			},
			...textOperations,
			...textFields,
			...modelOperations,
			...modelFields,
			...providerOperations,
			...providerFields,
		],
	};

	methods = {
		listSearch: { searchModels },
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		// Persisted by n8n for production executions only: round-robin position and latency.
		const state = this.getWorkflowStaticData('node') as GatewayState;

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			const resource = this.getNodeParameter('resource', itemIndex) as string;
			const operation = this.getNodeParameter('operation', itemIndex) as string;
			let secrets: string[] = [];

			try {
				if (resource === 'text' && (operation === 'generate' || operation === 'route')) {
					const outcome = await executeText(this, operation, itemIndex, state);
					secrets = outcome.providers.secrets;
					if (!outcome.result) throw outcome.error;
					// The model's own text is passed through untouched; the routing metadata
					// carries provider error messages from failed attempts, so it is redacted.
					const result = { ...outcome.result, routing: sanitize(outcome.result.routing, secrets) };
					returnData.push({
						json: result as unknown as IDataObject,
						pairedItem: { item: itemIndex },
					});
				} else if (resource === 'model' && operation === 'getAll') {
					const outcome = await executeGetModels(this, itemIndex);
					secrets = outcome.providers.secrets;
					if (!outcome.models) throw outcome.error;
					for (const model of outcome.models) {
						returnData.push({ json: model, pairedItem: { item: itemIndex } });
					}
				} else if (resource === 'provider' && operation === 'checkHealth') {
					const outcome = await executeHealthCheck(this, itemIndex);
					secrets = outcome.providers.secrets;
					for (const result of outcome.results) {
						returnData.push({
							json: sanitize(result, secrets) as unknown as IDataObject,
							pairedItem: { item: itemIndex },
						});
					}
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`The operation "${operation}" is not supported for "${resource}"`,
						{ itemIndex },
					);
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: failureOutput(error, secrets), pairedItem: { item: itemIndex } });
					continue;
				}
				throw toNodeError(this.getNode(), error, itemIndex, secrets);
			}
		}

		return [returnData];
	}
}
