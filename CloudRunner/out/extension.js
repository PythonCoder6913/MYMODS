"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
function activate(context) {
    const outputChannel = vscode.window.createOutputChannel('MYMODS Cloud Runner');
    context.subscriptions.push(outputChannel);
    const testConnection = vscode.commands.registerCommand('mymodsCloudRunner.testJupyter', async () => {
        const extension = vscode.extensions.getExtension('ms-toolsai.jupyter');
        if (!extension) {
            vscode.window.showErrorMessage('MYMODS: Jupyter extension not found.');
            return;
        }
        try {
            const jupyter = await extension.activate();
            const notebookEditor = vscode.window.activeNotebookEditor;
            if (!notebookEditor) {
                vscode.window.showWarningMessage('Open a connected Colab notebook first.');
                return;
            }
            const kernel = await jupyter.kernels.getKernel(notebookEditor.notebook.uri);
            if (!kernel) {
                vscode.window.showWarningMessage('No active kernel found.');
                return;
            }
            const testCode = `
import sys
print("Hello from MYMODS Cloud Runner!")
print("Python:", sys.version)
print("Platform:", sys.platform)
print("Calculation:", 123 * 456)
`;
            const cancellation = new vscode.CancellationTokenSource();
            outputChannel.clear();
            outputChannel.show(true);
            outputChannel.appendLine('Sending code to Colab...');
            try {
                for await (const output of kernel.executeCode(testCode, cancellation.token)) {
                    for (const item of output.items) {
                        const data = item.data;
                        if (data &&
                            typeof data === 'object' &&
                            '0' in data) {
                            const bytes = Object.values(data);
                            const text = new TextDecoder().decode(new Uint8Array(bytes));
                            outputChannel.append(text);
                        }
                        else {
                            outputChannel.appendLine(JSON.stringify(item));
                        }
                    }
                }
                outputChannel.appendLine('\nExecution stream completed.');
                vscode.window.showInformationMessage('MYMODS: Remote execution completed!');
            }
            finally {
                cancellation.dispose();
            }
        }
        catch (error) {
            vscode.window.showErrorMessage(`Execution error: ${String(error)}`);
        }
    });
    context.subscriptions.push(testConnection);
}
function deactivate() { }
//# sourceMappingURL=extension.js.map