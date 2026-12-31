
import * as vscode from 'vscode';
import type { Jupyter } from '@vscode/jupyter-extension';

export function activate(context: vscode.ExtensionContext) {
    const outputChannel = vscode.window.createOutputChannel(
        'MYMODS Cloud Runner'
    );

    context.subscriptions.push(outputChannel);

    const testConnection = vscode.commands.registerCommand(
        'mymodsCloudRunner.testJupyter',
        async () => {
            const extension =
                vscode.extensions.getExtension<Jupyter>(
                    'ms-toolsai.jupyter'
                );

            if (!extension) {
                vscode.window.showErrorMessage(
                    'MYMODS: Jupyter extension not found.'
                );
                return;
            }

            try {
                const jupyter = await extension.activate();
                const notebookEditor =
                    vscode.window.activeNotebookEditor;

                if (!notebookEditor) {
                    vscode.window.showWarningMessage(
                        'Open a connected Colab notebook first.'
                    );
                    return;
                }

                const kernel = await jupyter.kernels.getKernel(
                    notebookEditor.notebook.uri
                );

                if (!kernel) {
                    vscode.window.showWarningMessage(
                        'No active kernel found.'
                    );
                    return;
                }

                const testCode = `
import sys
print("Hello from MYMODS Cloud Runner!")
print("Python:", sys.version)
print("Platform:", sys.platform)
print("Calculation:", 123 * 456)
`;

                const cancellation =
                    new vscode.CancellationTokenSource();

                outputChannel.clear();
                outputChannel.show(true);
                outputChannel.appendLine(
                    'Sending code to Colab...'
                );

                try {
                    for await (
                        const output of kernel.executeCode(
                            testCode,
                            cancellation.token
                        )
                    ) {
                        for (const item of output.items) {
                            const data = item.data;

                            if (
                                data &&
                                typeof data === 'object' &&
                                '0' in data
                            ) {
                                const bytes = Object.values(data) as number[];
                                const text = new TextDecoder().decode(
                                    new Uint8Array(bytes)
                                );

                                outputChannel.append(text);
                            } else {
                                outputChannel.appendLine(
                                    JSON.stringify(item)
                                );
                            }
                        }
                    }

                    outputChannel.appendLine(
                        '\nExecution stream completed.'
                    );

                    vscode.window.showInformationMessage(
                        'MYMODS: Remote execution completed!'
                    );
                } finally {
                    cancellation.dispose();
                }

            } catch (error) {
                vscode.window.showErrorMessage(
                    `Execution error: ${String(error)}`
                );
            }
        }
    );

    context.subscriptions.push(testConnection);
}

export function deactivate() {}
