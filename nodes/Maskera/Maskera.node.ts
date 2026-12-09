import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { maskText, parseRestoreMap, restoreText } from './Maskera.utils';
import type { DetectionMode } from './Maskera.utils';

const SAFE_ERROR_MESSAGES = new Set<string>([
	'Unsupported operation',
	'Text must be a string',
	'Detection Mode must be "standard" or "extended"',
	'Restore Map must be valid JSON',
	'Restore Map must be a JSON object',
	'Restore Map must contain non-empty placeholder keys and string values',
]);

function isDetectionMode(value: unknown): value is DetectionMode {
	return value === 'standard' || value === 'extended';
}

export class Maskera implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Maskera',
		name: 'maskera',
		icon: {
			light: 'file:maskera.svg',
			dark: 'file:maskera.dark.svg',
		},
		group: ['transform'],
		version: 1,
		usableAsTool: true,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Redact and restore Swedish PII locally',
		defaults: {
			name: 'Maskera',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Redact',
						value: 'redact',
						action: 'Redact PII from text',
						description: 'Replace detected personal data with stable placeholders',
					},
					{
						name: 'Restore',
						value: 'restore',
						action: 'Restore PII in text',
						description: 'Replace Maskera placeholders with their original values',
					},
				],
				default: 'redact',
			},
			{
				displayName: 'Text',
				name: 'sourceText',
				type: 'string',
				typeOptions: {
					rows: 5,
				},
				required: true,
				default: '',
				placeholder: 'Kundens personnummer är 19900101-2385',
				description: 'Text containing the personal data to redact',
				displayOptions: {
					show: {
						operation: ['redact'],
					},
				},
			},
			{
				displayName: 'Detection Mode',
				name: 'detectionMode',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Extended',
						value: 'extended',
						description: 'Also detect addresses, apartment numbers, and registration plates',
					},
					{
						name: 'Standard',
						value: 'standard',
						description: 'Use checksum-validated and high-confidence detectors',
					},
				],
				default: 'standard',
				required: true,
				description: 'Whether to include opt-in heuristic detectors',
				displayOptions: {
					show: {
						operation: ['redact'],
					},
				},
			},
			{
				displayName: 'Text',
				name: 'processedText',
				type: 'string',
				typeOptions: {
					rows: 5,
				},
				required: true,
				default: '',
				placeholder: 'Kontakta kunden på [EPOST_1]',
				description: 'Processed text containing Maskera placeholders',
				displayOptions: {
					show: {
						operation: ['restore'],
					},
				},
			},
			{
				displayName: 'Restore Map',
				name: 'restoreMap',
				type: 'json',
				required: true,
				default: '{}',
				description: 'Placeholder map returned by an earlier Maskera Redact operation',
				displayOptions: {
					show: {
						operation: ['restore'],
					},
				},
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				const operation = this.getNodeParameter('operation', itemIndex);

				if (operation === 'redact') {
					const sourceText = this.getNodeParameter('sourceText', itemIndex);
					if (typeof sourceText !== 'string') {
						throw new NodeOperationError(this.getNode(), 'Text must be a string', { itemIndex });
					}
					const detectionMode = this.getNodeParameter('detectionMode', itemIndex, 'standard');
					if (!isDetectionMode(detectionMode)) {
						throw new NodeOperationError(
							this.getNode(),
							'Detection Mode must be "standard" or "extended"',
							{ itemIndex },
						);
					}
					const result = maskText(sourceText, detectionMode);

					returnData.push({
						json: {
							maskedText: result.maskedText,
							restoreMap: result.restoreMap as IDataObject,
							detectionCount: result.detectionCount,
							detectedLabels: result.detectedLabels,
							redactions: result.redactions as unknown as IDataObject[],
						},
						pairedItem: { item: itemIndex },
					});
					continue;
				}

				if (operation === 'restore') {
					const processedText = this.getNodeParameter('processedText', itemIndex);
					if (typeof processedText !== 'string') {
						throw new NodeOperationError(this.getNode(), 'Text must be a string', { itemIndex });
					}
					let rawRestoreMap: unknown;
					try {
						rawRestoreMap = this.getNodeParameter('restoreMap', itemIndex);
					} catch {
						throw new NodeOperationError(this.getNode(), 'Restore Map must be valid JSON', {
							itemIndex,
						});
					}
					const restoreMapResult = parseRestoreMap(rawRestoreMap);

					if (!restoreMapResult.ok) {
						throw new NodeOperationError(this.getNode(), restoreMapResult.error, { itemIndex });
					}

					const result = restoreText(processedText, restoreMapResult.map);

					returnData.push({
						json: {
							restoredText: result.restoredText,
							restoredPlaceholderCount: result.restoredPlaceholderCount,
						},
						pairedItem: { item: itemIndex },
					});
					continue;
				}

				throw new NodeOperationError(this.getNode(), 'Unsupported operation', {
					itemIndex,
				});
			} catch (error) {
				const rawMessage = error instanceof Error ? error.message : '';
				const message = SAFE_ERROR_MESSAGES.has(rawMessage)
					? rawMessage
					: 'Maskera operation failed';

				if (this.continueOnFail()) {
					returnData.push({
						json: { error: message },
						pairedItem: { item: itemIndex },
					});
					continue;
				}

				throw new NodeOperationError(this.getNode(), message, { itemIndex });
			}
		}

		return [returnData];
	}
}
