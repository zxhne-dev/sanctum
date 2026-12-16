import initJolt from 'jolt-physics';
import type JoltNS from 'jolt-physics';

export const LAYER_NON_MOVING = 0;
export const LAYER_MOVING = 1;

export interface JoltContext {
  Jolt: typeof JoltNS;
  jolt: JoltNS.JoltInterface;
  physicsSystem: JoltNS.PhysicsSystem;
  bodyInterface: JoltNS.BodyInterface;
}

export async function createJoltWorld(): Promise<JoltContext> {
  const Jolt = await initJolt();

  const objectFilter = new Jolt.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
  objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);

  const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  const bpNonMoving = new Jolt.BroadPhaseLayer(0);
  const bpMoving = new Jolt.BroadPhaseLayer(1);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, bpNonMoving);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);

  const objVsBpFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
    bpInterface,
    2,
    objectFilter,
    2
  );

  const settings = new Jolt.JoltSettings();
  settings.mMaxBodies = 2048;
  settings.mMaxBodyPairs = 4096;
  settings.mMaxContactConstraints = 2048;
  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpInterface;
  settings.mObjectVsBroadPhaseLayerFilter = objVsBpFilter;

  const jolt = new Jolt.JoltInterface(settings);
  const physicsSystem = jolt.GetPhysicsSystem();
  const bodyInterface = physicsSystem.GetBodyInterface();

  Jolt.destroy(bpNonMoving);
  Jolt.destroy(bpMoving);
  Jolt.destroy(settings);

  return { Jolt, jolt, physicsSystem, bodyInterface };
}

export function addStaticBox(
  ctx: JoltContext,
  x: number,
  y: number,
  z: number,
  hx: number,
  hy: number,
  hz: number
): JoltNS.BodyID {
  const { Jolt, bodyInterface } = ctx;
  const halfExtent = new Jolt.Vec3(hx, hy, hz);
  const shapeSettings = new Jolt.BoxShapeSettings(halfExtent);
  const shape = shapeSettings.Create().Get();
  const position = new Jolt.RVec3(x, y, z);
  const bodySettings = new Jolt.BodyCreationSettings(
    shape,
    position,
    Jolt.Quat.prototype.sIdentity(),
    Jolt.EMotionType_Static,
    LAYER_NON_MOVING
  );
  const body = bodyInterface.CreateBody(bodySettings);
  const id = body.GetID();
  bodyInterface.AddBody(id, Jolt.EActivation_DontActivate);
  Jolt.destroy(bodySettings);
  // Zwolnienie pamięci WASM (inaczej rośnie z każdym przeciwnikiem)
  Jolt.destroy(shapeSettings);
  Jolt.destroy(position);
  Jolt.destroy(halfExtent);
  return id;
}

export function addDynamicCapsule(
  ctx: JoltContext,
  x: number,
  y: number,
  z: number,
  halfHeight: number,
  radius: number
): JoltNS.BodyID {
  const { Jolt, bodyInterface } = ctx;
  const shapeSettings = new Jolt.CapsuleShapeSettings(halfHeight, radius);
  const shape = shapeSettings.Create().Get();
  const position = new Jolt.RVec3(x, y, z);
  const bodySettings = new Jolt.BodyCreationSettings(
    shape,
    position,
    Jolt.Quat.prototype.sIdentity(),
    Jolt.EMotionType_Dynamic,
    LAYER_MOVING
  );
  bodySettings.mAllowedDOFs =
    Jolt.EAllowedDOFs_TranslationX |
    Jolt.EAllowedDOFs_TranslationY |
    Jolt.EAllowedDOFs_TranslationZ;
  bodySettings.mLinearDamping = 6.0;
  bodySettings.mRestitution = 0.0;
  bodySettings.mFriction = 0.1;

  const body = bodyInterface.CreateBody(bodySettings);
  const id = body.GetID();
  bodyInterface.AddBody(id, Jolt.EActivation_Activate);
  Jolt.destroy(bodySettings);
  // Zwolnienie pamięci WASM (inaczej rośnie z każdym przeciwnikiem)
  Jolt.destroy(shapeSettings);
  Jolt.destroy(position);
  return id;
}
