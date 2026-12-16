import { describe, expect, it } from 'vitest';
import {
  buildTemplateResource,
  extractParams,
  processTemplateObject,
  substituteParams,
  templateTargetNamespace,
} from './templateUtils';

describe('processTemplateObject', () => {
  const vm = {
    metadata: { name: '${VM_NAME}', labels: { app: '${VM_NAME}-app' } },
    spec: {
      template: {
        spec: {
          domain: { cpu: { cores: '${{CPU_CORES}}' }, memory: { guest: '${MEMORY}' } },
          volumes: [{ name: 'cloudinit', cloudInitNoCloud: { userData: 'password: ${PASSWORD}' } }],
        },
      },
    },
  };
  const params = [
    { name: 'VM_NAME' },
    { name: 'CPU_CORES', value: '2' },
    { name: 'MEMORY', value: '2Gi' },
    { name: 'PASSWORD' },
  ];

  it('keeps quotes and backslashes inside the string value', () => {
    const evil = 'a", "injected": "x\\';
    const out = processTemplateObject(vm, params, { VM_NAME: 'vm-a', PASSWORD: evil });
    expect(out.spec.template.spec.volumes[0].cloudInitNoCloud.userData).toBe(`password: ${evil}`);
    expect(Object.keys(out.spec.template.spec.volumes[0].cloudInitNoCloud)).toEqual(['userData']);
    expect(out.metadata).toEqual({ name: 'vm-a', labels: { app: 'vm-a-app' } });
  });

  it('does not interpret replacement patterns like $& in values', () => {
    const out = processTemplateObject(vm, params, { VM_NAME: 'vm-a', PASSWORD: '$&$1$$' });
    expect(out.spec.template.spec.volumes[0].cloudInitNoCloud.userData).toBe('password: $&$1$$');
  });

  it('types a whole-field ${{PARAM}} as number/boolean, keeps ${PARAM} a string', () => {
    const out = processTemplateObject(vm, params, { VM_NAME: 'vm-a' });
    expect(out.spec.template.spec.domain.cpu.cores).toBe(2);
    expect(out.spec.template.spec.domain.memory.guest).toBe('2Gi');
    const asString = processTemplateObject({ a: '${N}', b: '${{N}}', c: 'x${{N}}' }, [
      { name: 'N', value: '4' },
    ]);
    expect(asString).toEqual({ a: '4', b: 4, c: 'x4' });
    expect(processTemplateObject({ b: '${{N}}' }, [{ name: 'N', value: 'true' }])).toEqual({
      b: true,
    });
    expect(processTemplateObject({ b: '${{N}}' }, [{ name: 'N', value: '{"x":1}' }])).toEqual({
      b: '{"x":1}',
    });
  });

  it('leaves unknown references alone and does not modify the input', () => {
    const input = { a: '${OTHER}', b: '${VM_NAME}' };
    const out = processTemplateObject(input, [{ name: 'VM_NAME' }], { VM_NAME: 'vm-a' });
    expect(out).toEqual({ a: '${OTHER}', b: 'vm-a' });
    expect(input.b).toBe('${VM_NAME}');
  });
});

describe('extractParams / substituteParams', () => {
  it('finds both reference forms', () => {
    expect(extractParams({ a: '${A}', b: '${{B}}', c: 'x-${A}' }).sort()).toEqual(['A', 'B']);
  });

  it('substitutes the message literally', () => {
    expect(substituteParams('ssh ${USER}@vm', [{ name: 'USER' }], { USER: '$&"' })).toBe(
      'ssh $&"@vm'
    );
  });
});

describe('buildTemplateResource', () => {
  const vmResource = { metadata: { name: '${VM_NAME}', namespace: 'default' } };

  it('puts a new template in the VM namespace', () => {
    const t = buildTemplateResource({
      name: 'tpl-a',
      vmResource: { metadata: { namespace: 'tenant-a' } },
      parameters: [],
      message: '',
    });
    expect(t.metadata).toEqual({ name: 'tpl-a', namespace: 'tenant-a' });
  });

  it('keeps the edited template namespace, labels, annotations and resourceVersion', () => {
    const existing = {
      metadata: {
        name: 'tpl-a',
        namespace: 'tenant-a',
        labels: { team: 'site-a' },
        annotations: { description: 'base' },
        resourceVersion: '42',
        managedFields: [{}],
      },
      spec: { message: 'old', virtualMachine: {}, parameters: [], extra: true },
    };
    const t = buildTemplateResource({
      existing,
      name: 'tpl-a',
      vmResource,
      parameters: [{ name: 'VM_NAME' }],
      message: '',
    });
    expect(t.metadata).toEqual({
      name: 'tpl-a',
      namespace: 'tenant-a',
      labels: { team: 'site-a' },
      annotations: { description: 'base' },
      resourceVersion: '42',
    });
    expect(t.spec).toEqual({
      extra: true,
      // the VM inside follows the template namespace, whatever the editor held
      virtualMachine: { metadata: { name: '${VM_NAME}', namespace: 'tenant-a' } },
      parameters: [{ name: 'VM_NAME' }],
    });
  });
});

describe('templateTargetNamespace', () => {
  const params = [{ name: 'VM_NAME' }, { name: 'TARGET_NS', value: 'tenant-b' }];

  it("uses the namespace in the template's VM, with no parameter to choose", () => {
    const vm = { metadata: { name: '${VM_NAME}', namespace: 'tenant-a' } };
    expect(templateTargetNamespace(vm, params, {}, 'templates')).toEqual({
      namespace: 'tenant-a',
      parameters: [],
    });
  });

  it("falls back to the template's namespace when the VM has none", () => {
    const vm = { metadata: { name: '${VM_NAME}' } };
    expect(templateTargetNamespace(vm, params, {}, 'templates')).toEqual({
      namespace: 'templates',
      parameters: [],
    });
  });

  it('takes the namespace from a parameter when the template uses one', () => {
    const vm = { metadata: { namespace: '${TARGET_NS}' } };
    expect(templateTargetNamespace(vm, params, {}, 'templates')).toEqual({
      namespace: 'tenant-b',
      parameters: ['TARGET_NS'],
    });
    expect(templateTargetNamespace(vm, params, { TARGET_NS: 'tenant-c' }, 'templates')).toEqual({
      namespace: 'tenant-c',
      parameters: ['TARGET_NS'],
    });
  });
});
